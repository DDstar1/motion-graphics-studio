import "server-only";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { r2MediaPath, uploadMedia } from "@/lib/server/video-storage";

// Qwen voice generation on Vast serverless. The owner's voice library page
// polls every few seconds; each poll asks the Vast router for a worker (which
// keeps a cold boot going), and the first poll that gets one claims the voice
// and runs it with a synchronous request after the response is sent.
//
// State lives in the voice's `runpod_job_id` column, as for Vast renders:
//   vast:waiting:<voiceId>:<routerIndex>:<routerIndexTime>
//   vast:running:<voiceId>:<startedAt>

const VAST_API = "https://console.vast.ai/api/v0";
const VAST_ROUTER = "https://run.vast.ai/route/";
const ENDPOINT_NAME = process.env.VAST_VOICE_ENDPOINT_NAME?.trim() || "clipweave-qwen-voice";
const DEFAULT_VOICES = "comfyTR_platform_voices";
const DEFAULT_BUCKET = "comfytr-platform-voices";
// A router request lives for its 60 s replay timeout; refresh it before then.
const ROUTER_REUSE_MS = 50_000;
const QUEUE_TIMEOUT_MS = 45 * 60_000;
const RUN_TIMEOUT_MS = 10 * 60_000;
const GENERATE_TIMEOUT_MS = 280_000;

export type VoiceTarget = { table?: string; bucket?: string };

function voicePath(voiceId: string, target: VoiceTarget) {
  return r2MediaPath(`audio/${target.table === "comfyTR_user_voices" ? "user" : "platform"}/${voiceId}/voice.wav`);
}

export type VoiceRow = {
  id: string; voice_description: string; sample_text: string; language: string;
  seed: number | string; status: string; runpod_job_id: string | null; created_at: string;
};
type RouteGrant = { url?: string; request_idx?: number; signature?: string; [key: string]: unknown };
type VastEndpoint = Record<string, unknown> & {
  id?: number;
  endpoint_name?: string;
  api_key?: string;
  max_workers?: number;
  min_load?: number;
  inactivity_timeout?: number;
};

export function voiceProvider() {
  return "vast" as const;
}

export function initialVastVoiceState(voiceId: string) {
  return `vast:waiting:${voiceId}:0:0`;
}

async function jsonRequest(url: string, key: string, body?: unknown, timeoutMs = 15000, method?: string) {
  const response = await fetch(url, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw new Error(`Vast request failed (${response.status}).`);
  return data;
}

function accountKey() {
  const key = process.env.VASTAI_API_KEY?.trim();
  if (!key) throw new Error("Vast is not configured on this deployment.");
  return key;
}

async function voiceEndpoint(account: string): Promise<VastEndpoint & { id: number; api_key: string }> {
  const data = await jsonRequest(`${VAST_API}/endptjobs/`, account);
  const endpoints = Array.isArray(data.results) ? data.results as VastEndpoint[] : [];
  const endpoint = endpoints.find((item) => item.endpoint_name === ENDPOINT_NAME);
  if (!endpoint || !Number.isFinite(Number(endpoint.id)))
    throw new Error(`Vast endpoint ${ENDPOINT_NAME} is not set up.`);
  if (typeof endpoint.api_key !== "string" || !endpoint.api_key)
    throw new Error(`Vast endpoint ${ENDPOINT_NAME} has no routing key.`);
  return endpoint as VastEndpoint & { id: number; api_key: string };
}

async function updateVoiceEndpoint(
  account: string,
  endpoint: VastEndpoint,
  settings: { max_workers: number; cold_workers: number },
) {
  return jsonRequest(`${VAST_API}/endptjobs/${Number(endpoint.id)}/`, account, {
    endpoint_name: ENDPOINT_NAME,
    min_load: Math.max(0, Number(endpoint.min_load) || 0),
    inactivity_timeout: Math.max(0, Number(endpoint.inactivity_timeout) || 180),
    ...settings,
  }, 15000, "PUT");
}

async function endpointKey() {
  const account = accountKey();
  const endpoint = await voiceEndpoint(account);
  // Cleanup parks the voice endpoint at zero workers. The next voice request
  // restores one cold worker before asking Vast to route it.
  if (!(Number(endpoint.max_workers) >= 1))
    await updateVoiceEndpoint(account, endpoint, { max_workers: 1, cold_workers: 1 });
  return endpoint.api_key;
}

// Stop Vast from replacing a stopped Qwen worker, then remove any remaining
// worker disk. endpointKey() unparks this endpoint before the next voice job.
export async function parkVastVoiceWorkers() {
  const account = accountKey();
  const endpoint = await voiceEndpoint(account);
  await updateVoiceEndpoint(account, endpoint, { max_workers: 0, cold_workers: 0 });
  const data = await jsonRequest("https://console.vast.ai/api/v1/instances/", account);
  const instances = Array.isArray(data.instances) ? data.instances as Record<string, unknown>[] : [];
  const prefix = `${ENDPOINT_NAME}:${Number(endpoint.id)}:`;
  const destroyed: number[] = [];
  for (const instance of instances) {
    if (!String(instance.label ?? "").startsWith(prefix)) continue;
    try {
      await jsonRequest(`${VAST_API}/instances/${Number(instance.id)}/`, account, undefined, 15000, "DELETE");
      destroyed.push(Number(instance.id));
    } catch { /* It may already be gone; the endpoint remains parked. */ }
  }
  return destroyed;
}

async function saveAudio(db: SupabaseClient, voiceId: string, base64: string, state: string, target: VoiceTarget) {
  const bytes = Buffer.from(base64.replace(/^data:audio\/wav;base64,/, ""), "base64");
  if (!bytes.length || bytes.length > 12 * 1024 * 1024) throw new Error("Generated audio is invalid.");
  const path = voicePath(voiceId, target);
  await uploadMedia(path, bytes, "audio/wav");
  await db.from(target.table ?? DEFAULT_VOICES).update({
    status: "ready", storage_path: path, completed_at: new Date().toISOString(), error_message: null,
  }).eq("id", voiceId).eq("runpod_job_id", state);
}

async function fail(db: SupabaseClient, voice: VoiceRow, state: string | null, message: string, target: VoiceTarget = {}) {
  let update = db.from(target.table ?? DEFAULT_VOICES).update({ status: "failed", error_message: message }).eq("id", voice.id);
  if (state) update = update.eq("runpod_job_id", state);
  await update;
  return { ...voice, status: "failed", error_message: message };
}

async function generate(db: SupabaseClient, voice: VoiceRow, key: string, grant: RouteGrant, state: string, target: VoiceTarget) {
  try {
    const result = await jsonRequest(new URL("/generate/sync", grant.url!).toString(), key, {
      auth_data: grant,
      payload: { input: {
        text: voice.sample_text, instruct: voice.voice_description, language: voice.language,
        seed: Number(voice.seed), filename: `${voice.id}.wav`,
      } },
    }, GENERATE_TIMEOUT_MS);
    const audio = result.audio as { data?: unknown } | undefined;
    if (typeof audio?.data !== "string" || !audio.data)
      throw new Error(typeof result.error === "string" ? result.error : "Qwen completed without WAV audio.");
    await saveAudio(db, voice.id, audio.data, state, target);
  } catch (error) {
    await fail(db, voice, state, error instanceof Error ? error.message : "Voice generation failed.", target);
  }
}

// Moves a queued Vast voice one step forward. Called on every status poll.
export async function advanceVastVoice(db: SupabaseClient, voice: VoiceRow, target: VoiceTarget = {}) {
  const table = target.table ?? DEFAULT_VOICES;
  const state = voice.runpod_job_id ?? "";
  const [, phase, , first, second] = state.split(":");
  const now = Date.now();
  if (phase === "running") {
    if (now - Number(first) > RUN_TIMEOUT_MS) return fail(db, voice, state, "The voice worker stopped responding.", target);
    return voice;
  }
  if (now - Date.parse(voice.created_at) > QUEUE_TIMEOUT_MS)
    return fail(db, voice, state, "No Vast worker became available in 45 minutes.", target);

  const fresh = now - Number(second) < ROUTER_REUSE_MS;
  const key = await endpointKey();
  const grant = await jsonRequest(VAST_ROUTER, key, {
    endpoint: ENDPOINT_NAME, api_key: key, cost: 100,
    request_idx: fresh ? Number(first) : 0, replay_timeout: 60,
  }) as RouteGrant;
  const ready = typeof grant.url === "string" && /^https?:\/\//.test(grant.url) && typeof grant.signature === "string";
  if (!ready) {
    if (!fresh) {
      await db.from(target.table ?? DEFAULT_VOICES).update({
        runpod_job_id: `vast:waiting:${voice.id}:${Number(grant.request_idx) || 0}:${now}`,
      }).eq("id", voice.id).eq("runpod_job_id", state);
    }
    return voice;
  }
  // Only one poll may start the generation.
  const running = `vast:running:${voice.id}:${now}`;
  const { data: claimed } = await db.from(table)
    .update({ runpod_job_id: running, status: "running" })
    .eq("id", voice.id).eq("runpod_job_id", state).select("id");
  if (!claimed?.length) return voice;
  after(() => generate(db, voice, key, grant, running, target));
  return { ...voice, status: "running", runpod_job_id: running };
}
