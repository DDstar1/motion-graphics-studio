import "server-only";
import { z } from "zod";
import { adminClient } from "./admin.ts";
import { createNarrationAudio, readNarrationManifest } from "./narration-audio.ts";
import { soundForClient, type BackgroundSoundRow } from "./background-sounds.ts";
import { generatedAudioDetails, ElevenLabsError } from "../elevenlabs.ts";
import { narrationBeats, spokenTextIdentity, type NarrationAudio } from "../narration-workflow.ts";
import { spokenLines } from "../clip-dialogue.ts";
import { clipNarration } from "../narration.ts";
import type { NarratorVoice } from "../narration.ts";
import { narrationPreview } from "./narration-preview.ts";

const audioSchema = z.object({ soundId: z.uuid(), sourceOffset: z.number().finite().nonnegative(),
  duration: z.number().finite().positive().max(15), text: z.string().min(1).max(1200), voiceId: z.string().min(1).max(100) });
export async function ownedNarrationClip(owner: string, clipId: string) {
  const db = adminClient();
  const { data: clip, error } = await db.from("comfyTR_clips").select("*").eq("id", clipId).eq("owner_id", owner).maybeSingle();
  if (error) throw error;
  if (!clip) throw new ElevenLabsError("Clip not found.", 404);
  const { data: project, error: projectError } = await db.from("comfyTR_projects").select("id,project_kind,default_narrator_voice,story")
    .eq("id", clip.project_id).eq("owner_id", owner).single();
  if (projectError) throw projectError;
  const voice = project.default_narrator_voice as NarratorVoice | null;
  if (voice?.engine !== "elevenlabs") throw new ElevenLabsError("Choose a narrator voice for this narration project first.", 409);
  return { db, clip, project, voice };
}
export async function validateNarrationAudio(owner: string, projectId: string, expectedVoice: string | undefined,
  text: string, candidate: unknown, clipDuration: number) {
  const audio = audioSchema.parse(candidate);
  if (!expectedVoice || audio.voiceId !== expectedVoice || spokenTextIdentity(audio.text) !== spokenTextIdentity(text))
    throw new ElevenLabsError("This clip’s narration changed. Update narration before generating video.", 409);
  if (audio.duration > clipDuration + .001) throw new ElevenLabsError("The narration is longer than this clip. Increase the clip duration and update its prompt before generating.", 409);
  const { data: sound, error } = await adminClient().from("comfyTR_background_sounds").select("*").eq("id", audio.soundId)
    .eq("owner_id", owner).eq("status", "ready").maybeSingle();
  if (error) throw error;
  const scope = generatedAudioDetails(sound?.storage_path);
  if (!sound || scope.kind !== "narration" || scope.projectId !== projectId
    || !sound.storage_path?.startsWith(`r2:audio/background-sounds/${owner}/${audio.soundId}/`)) throw new ElevenLabsError("This clip’s saved narration is unavailable. Prepare its narration again.", 409);
  const manifest = await readNarrationManifest(owner, projectId, audio.soundId);
  const whole = spokenTextIdentity(manifest.text) === spokenTextIdentity(text) && audio.sourceOffset === 0 && Math.abs(audio.duration - manifest.duration) < .02;
  const matched = whole ? { sourceOffset: 0, duration: manifest.duration } : narrationBeats(manifest.text, manifest.words, manifest.duration).find(beat =>
    spokenTextIdentity(beat.text) === spokenTextIdentity(text) && Math.abs(beat.sourceOffset - audio.sourceOffset) < .02 && Math.abs(beat.duration - audio.duration) < .02);
  if (manifest.voice !== expectedVoice || !matched) throw new ElevenLabsError("This narration placement does not match the approved recording. Update narration before generating.", 409);
  if (matched.duration > clipDuration + .001) throw new ElevenLabsError("The narration is longer than this clip. Increase the clip duration and update its prompt before generating.", 409);
  // Use the immutable manifest boundary for playback/export and cache identity,
  // rather than allowing tiny client float changes to create extra derivatives.
  return { audio: { ...audio, sourceOffset: matched.sourceOffset, duration: matched.duration }, sound: sound as BackgroundSoundRow, manifest };
}
export async function clipNarrationForClient(owner: string, clipId: string) {
  const { clip, project, voice } = await ownedNarrationClip(owner, clipId);
  const candidate = (clip.narrator_voice as NarratorVoice | null)?.audio;
  if (!candidate) return { state: "missing", audio: null, voice: voice.name };
  try {
    const result = await validateNarrationAudio(owner, project.id, voice.elevenVoiceId,
      clipNarration({ technicalPrompt: clip.technical_prompt, narrationText: clip.narration_text, pendingDescription: clip.pending_description }), candidate, Number(clip.duration));
    const preview = await narrationPreview(owner, result.sound.storage_path!, result.audio);
    return { state: "ready", audio: result.audio, sound: { ...await soundForClient(result.sound), audioUrl: preview.audioUrl },
      playbackOffset: preview.playbackOffset, voice: voice.name };
  } catch {
    // Previous audio remains available for explicit listening, never silently reused as new speech.
    const unchanged = candidate.voiceId === voice.elevenVoiceId
      && spokenTextIdentity(candidate.text) === spokenTextIdentity(clipNarration({ technicalPrompt: clip.technical_prompt, narrationText: clip.narration_text, pendingDescription: clip.pending_description }));
    // Previous audio also needs a bounded preview; never fall back to the full
    // recording with a JavaScript timer, even while the prompt is being edited.
    let sound = null;
    try {
      if (!unchanged) {
        const previous = await validateNarrationAudio(owner, project.id, candidate.voiceId, candidate.text, candidate, 15);
        const preview = await narrationPreview(owner, previous.sound.storage_path!, previous.audio);
        sound = { ...await soundForClient(previous.sound), audioUrl: preview.audioUrl };
      }
    } catch { /* Keep the recoverable unavailable state without exposing storage errors. */ }
    return { state: unchanged ? "unavailable" : "changed", audio: candidate,
      sound, playbackOffset: 0, voice: voice.name };
  }
}
export async function updateClipNarration(owner: string, clipId: string) {
  const { db, clip, project, voice } = await ownedNarrationClip(owner, clipId);
  if (clip.pending_description || clip.requested_change || clip.continuity_stale) throw new ElevenLabsError("Update this clip’s prompt before preparing narration.", 409);
  const { data: active, error: activeError } = await db.from("comfyTR_render_jobs").select("id").eq("clip_id", clipId)
    .in("status", ["submitting", "queued", "running"]).limit(1);
  if (activeError) throw activeError;
  if (active?.length) throw new ElevenLabsError("Wait for this clip’s render to finish before updating narration.", 409);
  const text = clipNarration({ technicalPrompt: clip.technical_prompt, narrationText: clip.narration_text, pendingDescription: clip.pending_description });
  if (!text || text.length > 1200 || !voice.elevenVoiceId) throw new ElevenLabsError("Use a shorter off-screen narration and choose a narrator before preparing this clip.");
  if (text.split(/\s+/).length > 45) throw new ElevenLabsError("This narration is too long for one clip. Shorten its spoken words or add another clip before generating audio.");
  const existingAudio = (clip.narrator_voice as NarratorVoice | null)?.audio;
  if (existingAudio && existingAudio.voiceId === voice.elevenVoiceId && spokenTextIdentity(existingAudio.text) === spokenTextIdentity(text)) {
    const { data: savedSound, error: savedError } = await db.from("comfyTR_background_sounds").select("id").eq("id", existingAudio.soundId).eq("owner_id", owner).eq("status", "ready").maybeSingle();
    if (savedError) throw savedError;
    if (savedSound) {
      // A transient manifest/playback failure is never permission to purchase a
      // per-clip replacement of an unchanged section of the shared recording.
      const checked = await validateNarrationAudio(owner, project.id, voice.elevenVoiceId, text, existingAudio, Number(clip.duration));
      const preview = await narrationPreview(owner, checked.sound.storage_path!, checked.audio);
      return { narratorVoice: clip.narrator_voice as NarratorVoice,
        sound: { ...await soundForClient(checked.sound), audioUrl: preview.audioUrl }, playbackOffset: 0, reused: true };
    }
  }
  const result = await createNarrationAudio(owner, project.id, text, voice.elevenVoiceId, project.story);
  if (result.manifest.duration > Number(clip.duration) + .001) throw new ElevenLabsError("The saved narration is longer than this clip. Increase its duration and update the prompt; this audio will be reused when you retry.", 409);
  const audio: NarrationAudio = { soundId: result.sound.id, voiceId: voice.elevenVoiceId, text,
    sourceOffset: 0, duration: result.manifest.duration };
  const narratorVoice: NarratorVoice = { source: "generated", name: voice.name, engine: "elevenlabs", elevenVoiceId: voice.elevenVoiceId, audio };
  const { data: saved, error: saveError } = await db.from("comfyTR_clips").update({ narrator_voice: narratorVoice, narration_text: text })
    .eq("id", clipId).eq("owner_id", owner).eq("revision", clip.revision).eq("technical_prompt", clip.technical_prompt).select("id").maybeSingle();
  if (saveError) throw saveError;
  if (!saved) throw new ElevenLabsError("The clip changed while narration was preparing. Your audio is saved and can be reused on retry.", 409);
  const { data: readySound, error: soundError } = await db.from("comfyTR_background_sounds").select("storage_path")
    .eq("id", audio.soundId).eq("owner_id", owner).eq("status", "ready").single();
  if (soundError || !readySound?.storage_path) throw new ElevenLabsError("Your narration is saved. Retry its playback check.", 503);
  const preview = await narrationPreview(owner, readySound.storage_path, audio);
  return { narratorVoice, sound: { ...result.sound, audioUrl: preview.audioUrl }, playbackOffset: 0, reused: result.reused };
}
