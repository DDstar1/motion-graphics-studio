import { requestOrigin } from "../request-origin.ts";
import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { generatedAudioDetails } from "../elevenlabs.ts";
import { deleteMedia } from "./video-storage";

export const BACKGROUND_SOUNDS_TABLE = "comfyTR_background_sounds";
export const BACKGROUND_SOUND_CHUNK_SIZE = 3 * 1024 * 1024;
import { soundUploadPaths } from "./sound-paths.ts";
export { soundUploadPaths };
export type BackgroundSoundRow = {
  id: string;
  owner_id: string;
  name: string;
  status: "pending" | "processing" | "ready";
  upload_path: string;
  storage_path: string | null;
  duration: number | null;
  byte_size: number;
  content_type: string;
  created_at: string;
  processing_started_at: string | null;
};
export class SoundRequestError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}
export function requireSoundOrigin(request: Request) {
  if (request.headers.get("origin") !== requestOrigin(request))
    throw new SoundRequestError("Invalid request origin.", 403);
}
export function soundId(value: string) {
  const parsed = z.uuid().safeParse(value);
  if (!parsed.success) throw new SoundRequestError("Sound not found.", 404);
  return parsed.data;
}
function audioSigningSecret() {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SERVICE_KEY
    ?? process.env.VIDEO_R2_SECRET_ACCESS_KEY ?? process.env.CLOUDFLARE_SECRET_ACCESS_KEY;
  if (!secret) throw new Error("Background sound playback signing is unavailable.");
  return secret;
}
function audioSignature(id: string, owner: string, expires: number) {
  return createHmac("sha256", audioSigningSecret())
    .update(`clipweave-background-sound-audio\n${owner}\n${id}\n${expires}`).digest("hex");
}
/** A scoped playback capability enables native audio and Web Audio without a bearer header. */
export function backgroundSoundAudioUrl(id: string, owner: string, now = Date.now()) {
  const expires = Math.floor(now / 1000) + 3600;
  const query = new URLSearchParams({ owner, expires: String(expires), signature: audioSignature(id, owner, expires) });
  return `/api/background-sounds/${id}/audio?${query}`;
}
export function verifyBackgroundSoundAudio(id: string, owner: string, expires: number, signature: string, now = Date.now()) {
  const seconds = Math.floor(now / 1000);
  if (!z.uuid().safeParse(id).success || !z.uuid().safeParse(owner).success || !Number.isSafeInteger(expires)
      || expires <= seconds || expires > seconds + 3600 || !/^[a-f0-9]{64}$/.test(signature)) return false;
  return timingSafeEqual(Buffer.from(audioSignature(id, owner, expires), "hex"), Buffer.from(signature, "hex"));
}
export async function soundForClient(sound: BackgroundSoundRow) {
  if (sound.status !== "ready" || !sound.storage_path || !sound.duration)
    throw new SoundRequestError("This sound is not ready yet.", 409);
  return { id: sound.id, name: sound.name, duration: sound.duration, byteSize: sound.byte_size,
    audioUrl: backgroundSoundAudioUrl(sound.id, sound.owner_id), ...generatedAudioDetails(sound.storage_path) };
}
export function soundErrorResponse(error: unknown, fallback: string) {
  const auth = error instanceof Error && error.message === "AUTH_REQUIRED";
  const invalid = error instanceof z.ZodError || error instanceof SyntaxError;
  if (!auth && !invalid && !(error instanceof SoundRequestError))
    console.error("Background sound request failed", { code: typeof error === "object" && error && "code" in error ? error.code : "unknown" });
  return Response.json({ error: auth ? "Sign in to manage your background sounds." : error instanceof SoundRequestError
    ? error.message : invalid ? "Check the sound details and try again." : fallback },
  { status: auth ? 401 : error instanceof SoundRequestError ? error.status : invalid ? 400 : 503,
    headers: { "Cache-Control": "private, no-store" } });
}

/** Completion closes after one hour. Collect abandoned parts on the next upload. */
export async function clearAbandonedSoundUploads(db: SupabaseClient, owner: string) {
  const cutoff = new Date(Date.now() - 3600 * 1000).toISOString();
  const { data, error } = await db.from(BACKGROUND_SOUNDS_TABLE).select("id,upload_path,storage_path,status,processing_started_at")
    .eq("owner_id", owner).in("status", ["pending", "processing"]).lt("created_at", cutoff).limit(100);
  if (error) throw error;
  for (const row of data ?? []) {
    // A paid provider result can be uncertain. Never collect its durable reservation automatically.
    if (row.storage_path?.includes("/elevenlabs-")) continue;
    // An upload claimed just before the one-hour deadline can still be decoding.
    if (row.status === "processing" && Date.parse(row.processing_started_at) > Date.now() - 5 * 60 * 1000) continue;
    // Keep the row if R2 cleanup fails so a later upload can retry collection.
    await deleteMedia([...soundUploadPaths(row.upload_path), row.storage_path].filter((path): path is string => typeof path === "string"));
    const { error: deleted } = await db.from(BACKGROUND_SOUNDS_TABLE).delete().eq("owner_id", owner).eq("id", row.id)
      .in("status", ["pending", "processing"]).lt("created_at", cutoff);
    if (deleted) throw deleted;
  }
}
