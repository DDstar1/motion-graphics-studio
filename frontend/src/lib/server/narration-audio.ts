import "server-only";
import { adminClient } from "./admin.ts";
import { elevenAssetId } from "./elevenlabs-id.ts";
import { requirePublicNarrationVoice } from "./narration-catalog.ts";
import { BACKGROUND_SOUNDS_TABLE, soundForClient, type BackgroundSoundRow } from "./background-sounds.ts";
import { normalizeBackgroundAudio } from "./normalize-background-audio.ts";
import { makeRoomForGeneratedSounds } from "./sound-eviction.ts";
import { downloadMediaBounded, uploadMedia, deleteMedia, signedMediaUrl } from "./video-storage.ts";
import { ElevenLabsError } from "../elevenlabs.ts";
import { spokenTextIdentity, type NarrationWord } from "../narration-workflow.ts";
import { insertReceipt, stageReceipt } from "./eleven-receipts.ts";
import { falGenerateAudio, falDownloadAudio, FalAudioError } from "./fal-audio.ts";

import { NARRATION_TTS_MODEL, narrationPresetName } from "../narration-presets.ts";
import { whisperResponseSchema, whisperWordsToNarration } from "./narration-timing.ts";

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

export async function transcribeWithWhisper(audioUrl: string, _duration: number, owner: string, operationKey: string) {
  const result = await falGenerateAudio<unknown>("fal-ai/whisper", {
    audio_url: audioUrl, task: "transcribe", chunk_level: "word", diarize: false,
  }, 180_000, { ownerId: owner, operationKey });
  return whisperResponseSchema.parse(result);
}

export async function createNarrationAudio(owner: string, project: string, text: string, voiceId: string, _context: string) {
  void _context;
  const canonical = spokenTextIdentity(text);
  if (!canonical || text.length > 5000) throw new FalAudioError("Use between 1 and 5,000 narration characters.", 400);
  const db = adminClient();
  const voice = await requirePublicNarrationVoice(voiceId, owner);
  const resolvedVoice = narrationPresetName(voiceId);
  if (!resolvedVoice) throw new FalAudioError("Choose a new narrator voice from the available voices.", 409);
  const modelKey = NARRATION_TTS_MODEL;
  const ttsInput = { text: canonical, voice: resolvedVoice, speed: 1.0, stability: 0.5, similarity_boost: 0.75, timestamps: false };
  const id = elevenAssetId(owner, ["timed-turbo-narration-v1", project, voiceId, modelKey, ttsInput]);
  const root = `r2:audio/background-sounds/${owner}/${id}`;
  const path = `${root}/narration-${project}.m4a`, raw = `${root}/source.mp3`;
  const { data: previous, error } = await db.from(BACKGROUND_SOUNDS_TABLE).select("*").eq("id", id).eq("owner_id", owner).maybeSingle();
  if (error) throw error;
  if (previous?.status === "ready") return { sound: await soundForClient(previous as BackgroundSoundRow), manifest: await readNarrationManifest(owner, project, id), reused: true };
  let audioBytes: Buffer;
  if (previous) {
    try { audioBytes = Buffer.from(await downloadMediaBounded(raw, 25 * 1024 * 1024)); }
    catch {
      const result = await falGenerateAudio<{ audio: { url: string } }>(modelKey,
        ttsInput, 120_000, { ownerId: owner, operationKey: `tts-${id}`, resumeOnly: true });
      audioBytes = await falDownloadAudio(result.audio.url);
      await uploadMedia(raw, audioBytes, "audio/mpeg");
    }
  } else {
    await makeRoomForGeneratedSounds(owner);
    const { data: reservation, error: reservationError } = await db.rpc("comfyTR_reserve_background_sound", {
      p_owner: owner, p_id: id, p_name: `${voice.name} narration`, p_byte_size: 1, p_content_type: "audio/mp4" });
    if (reservationError?.code === "23505") throw new FalAudioError("This narration is already being prepared.", 409);
    if (reservationError) throw reservationError;
    if (!reservation) throw new FalAudioError("Your sound library is full. Remove an unused sound before preparing narration.", 409);
    const claimed = await db.from(BACKGROUND_SOUNDS_TABLE).update({ status: "processing", storage_path: path, processing_started_at: new Date().toISOString() }).eq("id", id).eq("owner_id", owner);
    if (claimed.error) throw claimed.error;
    try {
      await stageReceipt({
        ownerId: owner, soundId: id, projectId: project, operation: "tts", idempotencyId: id,
        provider: "fal", modelId: modelKey, voiceId: resolvedVoice, r2Paths: [path, manifestPath(owner, id)],
      });
      const ttsResult = await falGenerateAudio<{ audio: { url: string; content_type?: string } }>(
        modelKey,
        ttsInput,
        120_000, { ownerId: owner, operationKey: `tts-${id}` },
      );
      if (!ttsResult.audio?.url) throw new FalAudioError("The narrator returned no audio.");
      audioBytes = await falDownloadAudio(ttsResult.audio.url);
      await uploadMedia(raw, new Uint8Array(audioBytes), "audio/mpeg");
    } catch (failure) {
      // Retain the claim on uncertain submissions, failed downloads and storage outages.
      // The durable fal job can be resumed without another paid POST.
      if (failure instanceof FalAudioError && failure.confirmedRejection)
        await db.from(BACKGROUND_SOUNDS_TABLE).delete().eq("id", id).eq("owner_id", owner).eq("status", "processing");
      throw failure;
    }
  }
  const normalized = await normalizeBackgroundAudio(audioBytes);
  await uploadMedia(path, normalized.bytes, "audio/mp4");
  const audioUrl = await signedMediaUrl(path);
  const whisperResult = await transcribeWithWhisper(audioUrl, normalized.duration, owner, `timing-${id}`);
  const words = whisperWordsToNarration(whisperResult, canonical, normalized.duration);
  const manifest: NarrationManifest = { version: 1, owner, project, voice: voiceId, text: canonical, duration: normalized.duration, words };
  await uploadMedia(manifestPath(owner, id), Buffer.from(JSON.stringify(manifest)), "application/json");
  const { data: sound, error: saved } = await db.from(BACKGROUND_SOUNDS_TABLE).update({ status: "ready", storage_path: path,
    duration: normalized.duration, byte_size: normalized.bytes.byteLength, content_type: "audio/mp4" }).eq("id", id).eq("owner_id", owner).select("*").single();
  if (saved) throw saved;
  await insertReceipt({ ownerId: owner, soundId: id, projectId: project, operation: "tts", idempotencyId: id,
    provider: "fal", modelId: modelKey, voiceId: resolvedVoice, r2Paths: [path, manifestPath(owner, id)] }).catch(() => console.error("Narration receipt awaits recovery", { soundId: id }));
  await deleteMedia([raw]).catch(() => undefined);
  return { sound: await soundForClient(sound as BackgroundSoundRow), manifest, reused: Boolean(previous) };
}

export async function transcribeVoiceover(owner: string, project: string, soundId: string) {
  const db = adminClient();
  const { data: sound, error } = await db.from(BACKGROUND_SOUNDS_TABLE).select("*")
    .eq("id", soundId).eq("owner_id", owner).eq("status", "ready").single();
  if (error || !sound?.storage_path) throw new FalAudioError("The uploaded voiceover audio is unavailable.", 404);
  try {
    const manifest = await readNarrationManifest(owner, project, soundId);
    if (manifest.voice === "voiceover") return { sound: await soundForClient(sound as BackgroundSoundRow), manifest, transcription: manifest.text };
  } catch { /* No project-scoped transcription has been saved yet. */ }
  if (!Number.isFinite(sound.duration) || (sound.duration ?? 0) <= 0 || (sound.duration ?? 0) > 300) throw new FalAudioError("Voiceover must be five minutes or shorter.", 400);
  const audioUrl = await signedMediaUrl(sound.storage_path);
  const duration = sound.duration as number;
  const whisperResult = await transcribeWithWhisper(audioUrl, duration, owner, `upload-${soundId}-${project}`);
  const narrationText = whisperResult.text.trim();
  if (!narrationText) throw new FalAudioError("No speech was detected in the uploaded audio.", 400);
  const words = whisperWordsToNarration(whisperResult, narrationText, duration);
  const root = `r2:audio/background-sounds/${owner}/${soundId}`;
  const manifest: NarrationManifest = { version: 1, owner, project, voice: "voiceover", text: narrationText, duration, words };
  const manifestStoragePath = `${root}/narration-${project}.json`;
  await uploadMedia(manifestStoragePath, Buffer.from(JSON.stringify(manifest)), "application/json");
  await insertReceipt({
    ownerId: owner, soundId, projectId: project, operation: "transcription",
    idempotencyId: `whisper-${owner}-${soundId}-${project}`,
    provider: "fal", modelId: "whisper", r2Paths: [manifestStoragePath],
  }).catch(() => {});
  return { sound: await soundForClient(sound as BackgroundSoundRow), manifest, transcription: narrationText };
}
