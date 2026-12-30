import "server-only";
import { createHash } from "node:crypto";
import { readMediaJsonVersion, writeMediaJsonVersion } from "./video-storage.ts";

export class FalAudioError extends Error {
  readonly status: number;
  constructor(message: string, status = 503) { super(message); this.status = status; this.name = "FalAudioError"; }
  get confirmedRejection() { return this.status >= 400 && this.status < 500 && this.status !== 408 && this.status !== 409; }
}
function falKey() {
  const key = process.env.FAL_API_KEY?.trim();
  if (!key) throw new FalAudioError("Audio generation is temporarily unavailable.", 503);
  return key;
}
const endpoints = new Set(["fal-ai/kokoro/american-english", "fal-ai/elevenlabs/tts/turbo-v2.5", "elevenlabs/tts/eleven-v4-turbo", "fal-ai/whisper", "fal-ai/ace-step", "fal-ai/mmaudio-v2/text-to-audio", "openrouter/router/vision", "fal-ai/flux-2/klein/4b"]);
type QueuedJob = { requestId: string; statusUrl: string; responseUrl: string };
function queueUrl(value: string) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.hostname !== "queue.fal.run" || url.username || url.password || url.port)
    throw new FalAudioError("The audio service returned an invalid job location.");
  return url.toString();
}
export async function falQueueSubmit(endpointId: string, input: Record<string, unknown>): Promise<QueuedJob> {
  if (!endpoints.has(endpointId)) throw new FalAudioError("Unsupported audio model.", 400);
  const response = await fetch(`https://queue.fal.run/${endpointId}`, {
    method: "POST", headers: { Authorization: `Key ${falKey()}`, "Content-Type": "application/json" },
    body: JSON.stringify(input), signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    // Provider bodies may contain submitted private text or URLs. Log only status/model.
    console.error("fal audio submission rejected", { endpointId, status: response.status });
    throw new FalAudioError(response.status === 402 || response.status === 403
      ? "Audio generation is unavailable. Check the server's audio service balance and permissions."
      : "The audio service could not accept this request. Try again later.", response.status);
  }
  const queued = await response.json() as { request_id?: string; status_url?: string; response_url?: string };
  if (!queued.request_id || !/^[a-zA-Z0-9_-]{1,160}$/.test(queued.request_id)) throw new FalAudioError("The audio request was not confirmed. It will not be purchased again automatically.");
  return { requestId: queued.request_id,
    statusUrl: queueUrl(queued.status_url ?? `https://queue.fal.run/${endpointId}/requests/${queued.request_id}/status`),
    responseUrl: queueUrl(queued.response_url ?? `https://queue.fal.run/${endpointId}/requests/${queued.request_id}`) };
}
export async function falQueuePoll<T = unknown>(job: QueuedJob, timeoutMs = 300_000, maxResultChars = 200000): Promise<T> {
  const key = falKey(), deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const statusRes = await fetch(queueUrl(job.statusUrl), { headers: { Authorization: `Key ${key}` }, signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (statusRes?.status === 401 || statusRes?.status === 403) throw new FalAudioError("The saved audio request cannot be accessed. Check the audio service permissions.");
    if (statusRes?.ok) {
      const status = await statusRes.json() as { status: string };
      if (status.status === "COMPLETED") {
        const response = await fetch(queueUrl(job.responseUrl), { headers: { Authorization: `Key ${key}` }, signal: AbortSignal.timeout(30_000) });
        if (!response.ok) throw new FalAudioError("The saved audio result is not available yet. Retry to resume this request.");
        const result = await response.text();
        if (result.length > Math.min(maxResultChars, 1000000)) throw new FalAudioError("The audio service returned an oversized result.");
        return JSON.parse(result) as T;
      }
      if (status.status === "FAILED") throw new FalAudioError("The saved audio request failed. It will not be repurchased automatically.");
    }
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  throw new FalAudioError("Audio is still processing. Retry to resume the saved request.", 409);
}
export async function falDownloadAudio(value: string, maxBytes = 25 * 1024 * 1024): Promise<Buffer> {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.port ||
      !(url.hostname === "fal.media" || url.hostname.endsWith(".fal.media") || url.hostname.endsWith(".fal.ai")))
    throw new FalAudioError("The audio service returned an invalid media location.");
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(60_000) });
  if (!response.ok || !response.body || Number(response.headers.get("content-length") ?? 0) > maxBytes)
    throw new FalAudioError("The generated audio could not be downloaded.");
  const chunks: Uint8Array[] = []; let size = 0;
  const reader = response.body.getReader();
  try {
    while (true) {
      const part = await reader.read(); if (part.done) break;
      size += part.value.byteLength;
      if (size > maxBytes) { await reader.cancel(); throw new FalAudioError("The generated audio exceeds the size limit."); }
      chunks.push(part.value);
    }
  } finally { reader.releaseLock(); }
  if (!size) throw new FalAudioError("The audio service returned empty audio.");
  return Buffer.concat(chunks);
}
export type FalAudioOperation = { ownerId: string; operationKey: string; resumeOnly?: boolean };
type SavedJob = { version: 1; endpointId: string; state: "submitting" | "queued" | "completed" | "rejected";
  startedAt: string; job?: QueuedJob; result?: unknown; status?: number };
/** Conditional R2 writes claim a purchase once; ambiguous submission is never repeated. */
export async function falGenerateAudio<T = unknown>(endpointId: string, input: Record<string, unknown>, timeoutMs: number,
  operation: FalAudioOperation): Promise<T> {
  falKey();
  if (!endpoints.has(endpointId) || !/^[a-f0-9-]{36}$/i.test(operation.ownerId) || !operation.operationKey)
    throw new FalAudioError("Invalid audio operation.", 400);
  // Signed input URLs rotate. The caller supplies immutable sound/project identity.
  const identity = { ...input }; delete identity.audio_url;
  const hash = createHash("sha256").update(JSON.stringify([endpointId, operation.operationKey, identity])).digest("hex");
  const path = `r2:audio/fal-jobs/${operation.ownerId}/${hash}.json`;
  let saved = await readMediaJsonVersion<SavedJob>(path);
  if (!saved && operation.resumeOnly) throw new FalAudioError("This older audio submission needs manual recovery before retrying.", 409);
  if (!saved || saved.value.state === "rejected") {
    const claim: SavedJob = { version: 1, endpointId, state: "submitting", startedAt: new Date().toISOString() };
    if (!await writeMediaJsonVersion(path, claim, saved?.etag ?? null)) throw new FalAudioError("This audio request is already being prepared. Retry to resume it.", 409);
    saved = await readMediaJsonVersion<SavedJob>(path);
    if (!saved) throw new FalAudioError("Audio preparation could not be saved.");
    let job: QueuedJob;
    try { job = await falQueueSubmit(endpointId, input); }
    catch (failure) {
      if (failure instanceof FalAudioError && failure.confirmedRejection)
        await writeMediaJsonVersion(path, { ...claim, state: "rejected", status: failure.status }, saved.etag);
      throw failure;
    }
    if (!await writeMediaJsonVersion(path, { ...claim, state: "queued", job }, saved.etag))
      throw new FalAudioError("The audio request needs recovery. It will not be repurchased automatically.", 409);
    saved = await readMediaJsonVersion<SavedJob>(path);
  }
  if (!saved || saved.value.version !== 1 || saved.value.endpointId !== endpointId) throw new FalAudioError("The saved audio request is invalid.");
  if (saved.value.state === "completed") return saved.value.result as T;
  if (!saved.value.job) throw new FalAudioError("The audio submission is unconfirmed. It will not be purchased again automatically.", 409);
  const result = await falQueuePoll<T>(saved.value.job, timeoutMs);
  if (!await writeMediaJsonVersion(path, { ...saved.value, state: "completed", result }, saved.etag)) {
    const latest = await readMediaJsonVersion<SavedJob>(path);
    if (latest?.value.state !== "completed") throw new FalAudioError("The saved audio result needs recovery.");
  }
  return result;
}
let balanceCache: { until: number; balance: number | null; key: string } | undefined;
export async function falBalance(): Promise<number | null> {
  const key = process.env.FAL_BILLING_KEY?.trim() || process.env.FAL_API_KEY?.trim() || "";
  if (balanceCache?.key === key && balanceCache.until > Date.now()) return balanceCache.balance;
  let balance: number | null = null;
  if (key) try {
    const response = await fetch("https://api.fal.ai/v1/account/billing?expand=credits", {
      headers: { Authorization: `Key ${key}` }, signal: AbortSignal.timeout(10_000),
    });
    if (response.ok) {
      const data = await response.json() as { credits?: { current_balance?: number } };
      const value = data.credits?.current_balance;
      if (typeof value === "number" && Number.isFinite(value) && value >= 0) balance = value;
    }
    if (balance === null) console.warn("fal balance unavailable; allowing animated backgrounds", { status: response.status });
  } catch { console.warn("fal balance unavailable; allowing animated backgrounds"); }
  balanceCache = { key, until: Date.now() + (balance === null ? 30_000 : 120_000), balance };
  return balance;
}
export function falBalanceSufficient(balance: number | null) { return balance === null || balance >= 2; }
