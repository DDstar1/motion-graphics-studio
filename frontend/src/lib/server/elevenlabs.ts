import "server-only";
import { z } from "zod";
import { ElevenLabsError, elevenProviderError } from "../elevenlabs.ts";

export const elevenModels = ["eleven_v4", "eleven_v4_turbo"] as const;
const voiceId = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
export const audioRequest = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("music"), name: z.string().trim().min(1).max(100), prompt: z.string().trim().min(10).max(2000), seconds: z.number().int().min(3).max(120), confirmed: z.literal(true) }).strict(),
  z.object({ kind: z.literal("narration"), name: z.string().trim().min(1).max(100), projectId: z.uuid(), text: z.string().trim().min(1).max(5000), voiceId, model: z.enum(elevenModels).default("eleven_v4"), stability: z.number().min(0).max(1).default(0.5), similarity: z.number().min(0).max(1).default(0.75), confirmed: z.literal(true) }).strict(),
]);
export const designRequest = z.object({ action: z.literal("design"), name: z.string().trim().min(1).max(80), description: z.string().trim().min(20).max(1000), text: z.string().trim().min(100).max(1000), confirmed: z.literal(true) }).strict();
export const saveVoiceRequest = z.object({ action: z.literal("save"), id: z.uuid(), candidate: z.number().int().min(0).max(2) }).strict();
export function elevenConfigured() { return Boolean(process.env.ELEVENLABS_API_KEY?.trim()); }
export async function elevenRequest(path: string, body?: unknown, timeout = 15000) {
  const key = process.env.ELEVENLABS_API_KEY?.trim();
  if (!key) throw new ElevenLabsError("ElevenLabs is not configured on this deployment. Add ELEVENLABS_API_KEY to the server environment.", 503);
  let response: Response;
  try {
    response = await fetch(`https://api.elevenlabs.io${path}`, { method: body === undefined ? "GET" : "POST",
      headers: { "xi-api-key": key, ...(body instanceof FormData ? {} : { "Content-Type": "application/json" }) },
      ...(body === undefined ? {} : { body: body instanceof FormData ? body : JSON.stringify(body) }), cache: "no-store", signal: AbortSignal.timeout(timeout) });
  } catch { throw new ElevenLabsError("The ElevenLabs request was interrupted. It will not be retried automatically because it may already have used credits. Check your ElevenLabs history.", 503); }
  if (!response.ok) {
    const failure = await response.json().catch(() => ({}));
    throw elevenProviderError(response.status, typeof failure.detail?.status === "string" ? failure.detail.status : "");
  }
  return response;
}
export async function elevenAudio(response: Response) {
  if (!response.headers.get("content-type")?.startsWith("audio/")) throw new ElevenLabsError("ElevenLabs returned an unexpected audio format.", 503);
  const reader = response.body?.getReader();
  if (!reader) throw new ElevenLabsError("ElevenLabs returned no audio.", 503);
  const chunks: Uint8Array[] = []; let bytes = 0;
  while (true) { const next = await reader.read(); if (next.done) break; bytes += next.value.byteLength;
    if (bytes > 25 * 1024 * 1024) { await reader.cancel(); throw new ElevenLabsError("This generated audio exceeds the 25 MB library limit."); } chunks.push(next.value); }
  if (!bytes) throw new ElevenLabsError("ElevenLabs returned empty audio.", 503);
  return Buffer.concat(chunks);
}
export async function elevenSubscription() {
  const subscription = await (await elevenRequest("/v1/user/subscription")).json();
  return { tier: String(subscription.tier), active: subscription.status === "active", used: Number(subscription.character_count),
    limit: Number(subscription.character_limit), voiceLimit: Number(subscription.voice_limit),
    ...(Number.isSafeInteger(subscription.voice_slots_used) ? { voiceSlotsUsed: Number(subscription.voice_slots_used) } : {}),
    instantCloning: subscription.can_use_instant_voice_cloning === true,
    nextReset: Number(subscription.next_character_count_reset_unix) || 0 };
}
export async function requireElevenVoiceSlot() {
  const [subscription, page] = await Promise.all([
    elevenSubscription(),
    elevenRequest("/v2/voices?voice_type=personal&page_size=100").then(response => response.json()),
  ]);
  if (!subscription.active || !Number.isSafeInteger(subscription.voiceLimit) || !Array.isArray(page.voices) ||
      page.has_more || page.voices.length >= subscription.voiceLimit)
    throw new ElevenLabsError("No ElevenLabs voice slot is available. Existing voices and previews can still be used.", 409);
}
export async function elevenVoices() {
  const result = await (await elevenRequest("/v1/voices")).json();
  return (Array.isArray(result.voices) ? result.voices : []).map((voice: {voice_id: string; name: string; category: string; preview_url?: string}) => ({ id: voice.voice_id, name: voice.name, category: voice.category,
    ...(voice.preview_url?.startsWith("https://") ? { previewUrl: voice.preview_url } : {}) }));
}
export function audioEstimate(input: z.infer<typeof audioRequest>) {
  return input.kind === "music" ? { characters: 0, seconds: input.seconds, estimatedCredits: Math.ceil(input.seconds / 60 * 900), note: "Approximate music credit estimate; actual provider billing may differ." }
    : { characters: input.text.length, estimatedCredits: Math.ceil(input.text.length * (input.model.includes("turbo") || input.model.includes("flash") ? 0.5 : 1)), note: "Approximate text credit estimate; model, voice rates and account pricing can change the actual charge." };
}
