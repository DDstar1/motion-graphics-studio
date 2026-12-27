import "server-only";
import { z } from "zod";
import { adminClient } from "./admin.ts";
import { elevenAssetId } from "./elevenlabs-id.ts";
import { elevenRequest } from "./elevenlabs.ts";
import { requirePublicNarrationVoice } from "./narration-catalog.ts";
import { reserveElevenCredits, settleElevenCredits, reportElevenUnavailable } from "./elevenlabs-budget.ts";
import { BACKGROUND_SOUNDS_TABLE, soundForClient, type BackgroundSoundRow } from "./background-sounds.ts";
import { normalizeBackgroundAudio } from "./normalize-background-audio.ts";
import { makeRoomForGeneratedSounds } from "./sound-eviction.ts";
import { downloadMediaBounded, uploadMedia, deleteMedia } from "./video-storage.ts";
import { ElevenLabsError } from "../elevenlabs.ts";
import { alignedNarrationWords, spokenTextIdentity, type NarrationWord } from "../narration-workflow.ts";
import { prepareElevenDelivery } from "./elevenlabs-delivery.ts";
import { insertDeliveryCues } from "../elevenlabs-delivery.ts";
import { insertReceipt, stageReceipt, providerResponseMetadata } from "./eleven-receipts.ts";

const scribeWordSchema = z.object({ text: z.string(), type: z.enum(["word", "spacing", "audio_event"]),
  start: z.number().nullable().optional(), end: z.number().nullable().optional() });
const scribeResponseSchema = z.object({ language_code: z.string(), text: z.string(),
  words: z.array(scribeWordSchema), audio_duration_secs: z.number().optional() });

const alignmentSchema = z.object({ characters: z.array(z.string()).max(15000),
  character_start_times_seconds: z.array(z.number().finite()).max(15000),
  character_end_times_seconds: z.array(z.number().finite()).max(15000) });
export type NarrationManifest = { version: 1; owner: string; project: string; voice: string; text: string;
  duration: number; words: NarrationWord[] };
const manifestPath = (owner: string, sound: string) => `r2:audio/background-sounds/${owner}/${sound}/narration-manifest.json`;
export async function readNarrationManifest(owner: string, project: string, sound: string) {
  let bytes: Uint8Array;
  try { bytes = await downloadMediaBounded(`r2:audio/background-sounds/${owner}/${sound}/narration-${project}.json`, 256000); }
  catch { bytes = await downloadMediaBounded(manifestPath(owner, sound), 256000); }
  const parsed = JSON.parse(Buffer.from(bytes).toString("utf8")) as NarrationManifest;
  if (parsed.version !== 1 || parsed.owner !== owner || parsed.project !== project || !Array.isArray(parsed.words)
      || !Number.isFinite(parsed.duration) || parsed.duration <= 0 || typeof parsed.text !== "string")
    throw new ElevenLabsError("This narration does not belong to this project.", 409);
  return parsed;
}
async function boundedProviderJson(response: Response) {
  if (!response.body || !response.headers.get("content-type")?.includes("json")) throw new ElevenLabsError("ElevenLabs did not return narration timing.", 503);
  const reader = response.body.getReader(), chunks: Uint8Array[] = []; let size = 0;
  while (true) {
    const next = await reader.read(); if (next.done) break;
    size += next.value.byteLength;
    if (size > 36 * 1024 * 1024) { await reader.cancel(); throw new ElevenLabsError("The narration response exceeds the audio limit.", 503); }
    chunks.push(next.value);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
export async function createNarrationAudio(owner: string, project: string, text: string, voiceId: string, context: string) {
  const canonical = spokenTextIdentity(text);
  if (!canonical || text.length > 5000) throw new ElevenLabsError("Use between 1 and 5,000 narration characters, including delivery cues.");
  const db = adminClient();
  // Cue wording and visual changes never create another paid operation identity.
  const id = elevenAssetId(owner, ["timed-narration-v1", project, canonical, voiceId, "eleven_v4", .5, .75]);
  const root = `r2:audio/background-sounds/${owner}/${id}`;
  const path = `${root}/elevenlabs-narration-${project}.m4a`, raw = `${root}/source.mp3`, timing = `${root}/alignment.json`;
  const { data: previous, error } = await db.from(BACKGROUND_SOUNDS_TABLE).select("*").eq("id", id).eq("owner_id", owner).maybeSingle();
  if (error) throw error;
  if (previous?.status === "ready") return { sound: await soundForClient(previous as BackgroundSoundRow), manifest: await readNarrationManifest(owner, project, id), reused: true };
  let bytes: Uint8Array, alignment: z.infer<typeof alignmentSchema>;
  if (previous) {
    try { bytes = await downloadMediaBounded(raw, 25 * 1024 * 1024); alignment = alignmentSchema.parse(JSON.parse(Buffer.from(await downloadMediaBounded(timing, 256000)).toString("utf8"))); }
    catch { throw new ElevenLabsError("This narration is still running or its result is unconfirmed. It will not be purchased again automatically.", 409); }
  } else {
    const voice = await requirePublicNarrationVoice(voiceId, owner);
    await makeRoomForGeneratedSounds(owner);
    const { data: reservation, error: reservationError } = await db.rpc("comfyTR_reserve_background_sound", {
      p_owner: owner, p_id: id, p_name: `${voice.name} narration`, p_byte_size: 1, p_content_type: "audio/mpeg" });
    if (reservationError?.code === "23505") throw new ElevenLabsError("This narration is already being prepared.", 409);
    if (reservationError) throw reservationError;
    if (!reservation) throw new ElevenLabsError("Your sound library is full. Remove an unused sound before preparing narration.", 409);
    const claimed = await db.from(BACKGROUND_SOUNDS_TABLE).update({ status: "processing", storage_path: path, processing_started_at: new Date().toISOString() }).eq("id", id).eq("owner_id", owner);
    if (claimed.error) throw claimed.error;
    let reserved = false, providerStarted = false;
    try {
      // Conservative ceiling includes cue overhead; no public account quota is exposed.
      await reserveElevenCredits(id, Math.ceil((canonical.length + 500) * 2)); reserved = true;
      const prepared = await prepareElevenDelivery(text, context, {
        distinctId: owner,
        sessionId: project,
        traceId: crypto.randomUUID(),
      });
      const delivery = insertDeliveryCues(text, prepared.cues);
      providerStarted = true;
      const response = await elevenRequest(`/v1/text-to-speech/${encodeURIComponent(voiceId)}/with-timestamps?output_format=mp3_44100_128`,
        { text: delivery, model_id: "eleven_v4", voice_settings: { stability: .5, similarity_boost: .75 } }, 170000);
      const characterCost = response.headers.get("character-cost");
      await stageReceipt({
        ownerId: owner, soundId: id, projectId: project, operation: "tts", idempotencyId: id,
        ...providerResponseMetadata(response),
        modelId: "eleven_v4", voiceId, r2Paths: [path, manifestPath(owner, id)],
        characterCost: characterCost === null ? undefined : Number(characterCost),
      });
      const result = await boundedProviderJson(response);
      if (typeof result.audio_base64 !== "string" || !/^[A-Za-z0-9+/=\r\n]+$/.test(result.audio_base64)) throw new ElevenLabsError("ElevenLabs returned invalid audio.", 503);
      bytes = Buffer.from(result.audio_base64, "base64");
      if (!bytes.byteLength || bytes.byteLength > 25 * 1024 * 1024) throw new ElevenLabsError("ElevenLabs returned an invalid audio size.", 503);
      alignment = alignmentSchema.parse(result.alignment ?? result.normalized_alignment);
      await uploadMedia(raw, bytes, "audio/mpeg");
      await uploadMedia(timing, Buffer.from(JSON.stringify(alignment)), "application/json");
      await settleElevenCredits(id, "spent", undefined, characterCost === null ? undefined : Number(characterCost));
    } catch (failure) {
      const rejected = !providerStarted || failure instanceof ElevenLabsError && failure.confirmedRejection;
      if (rejected) {
        if (providerStarted && failure instanceof ElevenLabsError && [402, 403, 503].includes(failure.status)) await reportElevenUnavailable();
        if (reserved) await settleElevenCredits(id, "rejected");
        await db.from(BACKGROUND_SOUNDS_TABLE).delete().eq("id", id).eq("owner_id", owner).eq("status", "processing");
      }
      throw failure;
    }
  }
  const normalized = await normalizeBackgroundAudio(bytes!);
  const words = alignedNarrationWords(canonical, alignment!, normalized.duration);
  const manifest: NarrationManifest = { version: 1, owner, project, voice: voiceId, text: canonical, duration: normalized.duration, words };
  await uploadMedia(path, normalized.bytes, "audio/mp4");
  await uploadMedia(manifestPath(owner, id), Buffer.from(JSON.stringify(manifest)), "application/json");
  const { data: sound, error: saved } = await db.from(BACKGROUND_SOUNDS_TABLE).update({ status: "ready", storage_path: path,
    duration: normalized.duration, byte_size: normalized.bytes.byteLength, content_type: "audio/mp4" }).eq("id", id).eq("owner_id", owner).select("*").single();
  if (saved) throw saved;
  // Finalize only after both durable outputs and their database link exist.
  await insertReceipt({ ownerId: owner, soundId: id, projectId: project, operation: "tts", idempotencyId: id,
    modelId: "eleven_v4", voiceId, r2Paths: [path, manifestPath(owner, id)] }).catch(() => console.error("Narration receipt awaits recovery", { soundId: id }));
  await deleteMedia([raw, timing]).catch(() => undefined);
  return { sound: await soundForClient(sound as BackgroundSoundRow), manifest, reused: Boolean(previous) };
}

export async function transcribeVoiceover(owner: string, project: string, soundId: string) {
  const db = adminClient();
  const { data: sound, error } = await db.from(BACKGROUND_SOUNDS_TABLE).select("*")
    .eq("id", soundId).eq("owner_id", owner).eq("status", "ready").single();
  if (error || !sound?.storage_path) throw new ElevenLabsError("The uploaded voiceover audio is unavailable.", 404);
  try {
    const manifest = await readNarrationManifest(owner, project, soundId);
    if (manifest.voice === "voiceover") return { sound: await soundForClient(sound as BackgroundSoundRow), manifest, transcription: manifest.text };
  } catch { /* No project-scoped transcription has been saved yet. */ }
  if (!Number.isFinite(sound.duration) || (sound.duration ?? 0) <= 0 || (sound.duration ?? 0) > 300) throw new ElevenLabsError("Voiceover must be five minutes or shorter.", 400);
  const audioBytes = await downloadMediaBounded(sound.storage_path, 25 * 1024 * 1024);
  const form = new FormData();
  form.append("file", new Blob([audioBytes], { type: sound.content_type || "audio/mpeg" }), "voiceover.m4a");
  form.append("model_id", "scribe_v2");
  form.append("timestamps_granularity", "word");
  const response = await elevenRequest("/v1/speech-to-text", form, 180000);
  const result = scribeResponseSchema.parse(await boundedProviderJson(response));
  if (!result.text.trim()) throw new ElevenLabsError("No speech was detected in the uploaded audio.", 400);
  const duration = sound.duration as number;
  const narrationText = result.text.trim();
  const words: NarrationWord[] = [];
  let charOffset = 0;
  for (const w of result.words) {
    if (w.type !== "word") continue;
    const from = narrationText.indexOf(w.text, charOffset);
    const start = w.start, end = w.end;
    if (from < 0 || start == null || end == null || !Number.isFinite(start) || !Number.isFinite(end)
        || start < 0 || end < start || end > duration + 0.25 || (words.length && start < words[words.length - 1].start))
      throw new ElevenLabsError("The transcription timing could not be read. Try another recording.", 503);
    words.push({ text: w.text, start: Math.min(start, duration), end: Math.min(end, duration), from, to: from + w.text.length });
    charOffset = from + w.text.length;
  }
  if (!words.length) throw new ElevenLabsError("No words were detected in the uploaded audio.", 400);
  const root = `r2:audio/background-sounds/${owner}/${soundId}`;
  const manifest: NarrationManifest = { version: 1, owner, project, voice: "voiceover", text: narrationText, duration, words };
  const manifestStoragePath = `${root}/narration-${project}.json`;
  await uploadMedia(manifestStoragePath, Buffer.from(JSON.stringify(manifest)), "application/json");
  await insertReceipt({
    ownerId: owner, soundId, projectId: project, operation: "transcription",
    idempotencyId: `scribe-${owner}-${soundId}-${project}`,
    ...providerResponseMetadata(response),
    modelId: "scribe_v2", r2Paths: [manifestStoragePath],
  }).catch(() => {});
  return { sound: await soundForClient(sound as BackgroundSoundRow), manifest, transcription: narrationText };
}
