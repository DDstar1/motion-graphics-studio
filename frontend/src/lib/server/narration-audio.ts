import "server-only";
import { z } from "zod";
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

const whisperWordSchema = z.object({ word: z.string(), start: z.number(), end: z.number() });
const whisperResponseSchema = z.object({
  text: z.string(),
  chunks: z.array(z.object({
    text: z.string(),
    timestamp: z.tuple([z.number(), z.number().nullable()]),
  })).optional(),
  words: z.array(whisperWordSchema).optional(),
});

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

function whisperWordsToNarration(whisperResult: z.infer<typeof whisperResponseSchema>, narrationText: string, duration: number): NarrationWord[] {
  const rawWords: Array<{ word: string; start: number; end: number }> = [];
  if (whisperResult.words?.length) {
    for (const w of whisperResult.words) rawWords.push({ word: w.word.trim(), start: w.start, end: w.end });
  } else if (whisperResult.chunks?.length) {
    for (const chunk of whisperResult.chunks) {
      const words = chunk.text.trim().split(/\s+/);
      const start = chunk.timestamp[0];
      const end = chunk.timestamp[1] ?? duration;
      const step = words.length > 1 ? (end - start) / words.length : 0;
      for (let i = 0; i < words.length; i++) {
        if (!words[i]) continue;
        rawWords.push({ word: words[i], start: start + step * i, end: start + step * (i + 1) || end });
      }
    }
  }
  if (!rawWords.length) throw new FalAudioError("No words were detected in the audio.");
  const words: NarrationWord[] = [];
  let charOffset = 0;
  for (const w of rawWords) {
    if (!w.word) continue;
    const from = narrationText.indexOf(w.word, charOffset);
    if (from < 0) {
      const lower = narrationText.toLowerCase().indexOf(w.word.toLowerCase(), charOffset);
      if (lower >= 0) {
        words.push({ text: narrationText.slice(lower, lower + w.word.length), start: Math.min(w.start, duration), end: Math.min(w.end, duration), from: lower, to: lower + w.word.length });
        charOffset = lower + w.word.length;
        continue;
      }
      continue;
    }
    words.push({ text: w.word, start: Math.min(w.start, duration), end: Math.min(w.end, duration), from, to: from + w.word.length });
    charOffset = from + w.word.length;
  }
  if (!words.length) throw new FalAudioError("No matching words were detected in the audio.");
  return words;
}

export async function transcribeWithWhisper(audioUrl: string, duration: number): Promise<z.infer<typeof whisperResponseSchema>> {
  const result = await falGenerateAudio<unknown>("fal-ai/whisper", {
    audio_url: audioUrl,
    task: "transcribe",
    chunk_level: "word",
  }, 180_000);
  return whisperResponseSchema.parse(result);
}

export async function createNarrationAudio(owner: string, project: string, text: string, voiceId: string, _context: string) {
  const canonical = spokenTextIdentity(text);
  if (!canonical || text.length > 5000) throw new FalAudioError("Use between 1 and 5,000 narration characters.", 400);
  const db = adminClient();
  const resolvedVoice = voiceId.startsWith("kokoro:") ? voiceId.slice(7) : voiceId;
  const modelKey = voiceId.startsWith("kokoro:") ? "kokoro" : "kokoro";
  const id = elevenAssetId(owner, ["timed-narration-v1", project, canonical, voiceId, modelKey, 1.0]);
  const root = `r2:audio/background-sounds/${owner}/${id}`;
  const path = `${root}/narration-${project}.m4a`, raw = `${root}/source.wav`;
  const { data: previous, error } = await db.from(BACKGROUND_SOUNDS_TABLE).select("*").eq("id", id).eq("owner_id", owner).maybeSingle();
  if (error) throw error;
  if (previous?.status === "ready") return { sound: await soundForClient(previous as BackgroundSoundRow), manifest: await readNarrationManifest(owner, project, id), reused: true };
  let audioBytes: Buffer;
  if (previous) {
    try { audioBytes = Buffer.from(await downloadMediaBounded(raw, 25 * 1024 * 1024)); }
    catch { throw new FalAudioError("This narration is still running or its result is unconfirmed. It will not be purchased again automatically.", 409); }
  } else {
    const voice = await requirePublicNarrationVoice(voiceId, owner);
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
        provider: "fal", modelId: "kokoro/american-english", voiceId: resolvedVoice, r2Paths: [path, manifestPath(owner, id)],
      });
      const ttsResult = await falGenerateAudio<{ audio: { url: string; content_type?: string } }>(
        "fal-ai/kokoro/american-english",
        { prompt: canonical, voice: resolvedVoice, speed: 1.0 },
        120_000,
      );
      if (!ttsResult.audio?.url) throw new FalAudioError("Kokoro returned no audio.");
      audioBytes = await falDownloadAudio(ttsResult.audio.url);
      await uploadMedia(raw, new Uint8Array(audioBytes), "audio/wav");
    } catch (failure) {
      await db.from(BACKGROUND_SOUNDS_TABLE).delete().eq("id", id).eq("owner_id", owner).eq("status", "processing");
      throw failure;
    }
  }
  const normalized = await normalizeBackgroundAudio(audioBytes);
  await uploadMedia(path, normalized.bytes, "audio/mp4");
  const audioUrl = await signedMediaUrl(path);
  const whisperResult = await transcribeWithWhisper(audioUrl, normalized.duration);
  const words = whisperWordsToNarration(whisperResult, canonical, normalized.duration);
  const manifest: NarrationManifest = { version: 1, owner, project, voice: voiceId, text: canonical, duration: normalized.duration, words };
  await uploadMedia(manifestPath(owner, id), Buffer.from(JSON.stringify(manifest)), "application/json");
  const { data: sound, error: saved } = await db.from(BACKGROUND_SOUNDS_TABLE).update({ status: "ready", storage_path: path,
    duration: normalized.duration, byte_size: normalized.bytes.byteLength, content_type: "audio/mp4" }).eq("id", id).eq("owner_id", owner).select("*").single();
  if (saved) throw saved;
  await insertReceipt({ ownerId: owner, soundId: id, projectId: project, operation: "tts", idempotencyId: id,
    provider: "fal", modelId: "kokoro/american-english", voiceId: resolvedVoice, r2Paths: [path, manifestPath(owner, id)] }).catch(() => console.error("Narration receipt awaits recovery", { soundId: id }));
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
  const whisperResult = await transcribeWithWhisper(audioUrl, duration);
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
