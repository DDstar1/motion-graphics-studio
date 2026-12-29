import "server-only";
import { z } from "zod";
import { ElevenLabsError } from "@/lib/elevenlabs";
import { FalAudioError, falBalance, falBalanceSufficient } from "@/lib/server/fal-audio";
import { ELEVEN_UNAVAILABLE } from "@/lib/narration-workflow";
import { createNarrationAudio, transcribeVoiceover } from "@/lib/server/narration-audio";
import { makeCreativePlan } from "@/lib/server/motion-graphics";
import { readNarrationManifest } from "@/lib/server/narration-audio";
import { apiError, authorizedProject, checkOrigin } from "../shared";

export const runtime = "nodejs";
export const maxDuration = 240;
const ttsSchema = z.object({ projectId: z.uuid(), narration: z.string().trim().min(1).max(5000),
  voiceId: z.string().min(1).max(100), backgroundAudioEnabled: z.boolean().default(true), animateScenes: z.boolean().default(false), confirmed: z.literal(true) }).strict();
const voiceoverSchema = z.object({ projectId: z.uuid(), voiceoverSoundId: z.uuid(),
  backgroundAudioEnabled: z.boolean().default(true), animateScenes: z.boolean().default(false), confirmed: z.literal(true) }).strict();
const visualSchema = z.object({ projectId: z.uuid(), duration: z.number().int().min(1).max(300),
  backgroundAudioEnabled: z.boolean().default(false), animateScenes: z.boolean().default(false), confirmed: z.literal(true) }).strict();
const schema = z.union([ttsSchema, voiceoverSchema, visualSchema]);

export async function POST(request: Request) {
  let narrationMode: "generated" | "upload" | null = null;
  try {
    checkOrigin(request);
    const input = schema.parse(await request.json());
    const { user, db, project, references } = await authorizedProject(request, input.projectId);
    if (references.some(reference => !reference.description?.trim())) return Response.json({
      code: "REFERENCE_BRIEFS_REQUIRED",
      error: "Add an image brief to every reference image before creating or updating your video plan.",
    }, { status: 400 });
    if (input.animateScenes && !falBalanceSufficient(await falBalance())) return Response.json({
      code: "ANIMATED_BACKGROUNDS_UNAVAILABLE",
      error: "Animated backgrounds are temporarily unavailable. Turn them off before creating your scene plan.",
    }, { status: 503 });
    const existing = await db.from("comfyTR_motion_graphics_projects").select("narration_text,voice_id,narration_sound_id,narration_manifest")
      .eq("project_id", input.projectId).eq("owner_id", user.id).maybeSingle();
    if (existing.error) throw existing.error;
    narrationMode = "voiceoverSoundId" in input ? "upload" : "narration" in input ? "generated" : null;
    let soundId: string | null, narrationText: string | null;
    let manifest: Awaited<ReturnType<typeof readNarrationManifest>> | { mode: "visual"; duration: number; words: [] };
    if ("duration" in input) {
      soundId = null;
      narrationText = null;
      manifest = { mode: "visual", duration: input.duration, words: [] };
    } else if ("voiceoverSoundId" in input) {
      if (existing.data?.narration_sound_id === input.voiceoverSoundId && existing.data.voice_id === "voiceover") {
        soundId = z.uuid().parse(existing.data.narration_sound_id);
        manifest = await readNarrationManifest(user.id, input.projectId, soundId);
        narrationText = manifest.text;
      } else {
        const result = await transcribeVoiceover(user.id, input.projectId, input.voiceoverSoundId);
        soundId = result.sound.id;
        manifest = result.manifest;
        narrationText = result.transcription;
      }
    } else {
      narrationText = input.narration;
      if (existing.data?.narration_text === input.narration && existing.data.voice_id === input.voiceId) {
        soundId = z.uuid().parse(existing.data.narration_sound_id);
        manifest = await readNarrationManifest(user.id, input.projectId, soundId);
      } else {
        const audio = await createNarrationAudio(user.id, input.projectId, input.narration, input.voiceId,
          `${project.story}\n\nApproved narration: ${input.narration}`);
        soundId = audio.sound.id;
        manifest = audio.manifest;
      }
    }
    const context = { distinctId: user.id, sessionId: input.projectId, traceId: crypto.randomUUID() };
    const renderOptions = { backgroundAudioEnabled: input.backgroundAudioEnabled, animateScenes: input.animateScenes };
    const plan = await makeCreativePlan({ prompt: project.story, narration: narrationText, duration: manifest.duration, words: manifest.words, references, renderOptions }, context);
    const voiceId = "duration" in input ? null : "voiceoverSoundId" in input ? "voiceover" : input.voiceId;
    const saved = await db.from("comfyTR_motion_graphics_projects").upsert({
      project_id: input.projectId, owner_id: user.id, narration_text: narrationText, voice_id: voiceId,
      narration_sound_id: soundId, narration_manifest: manifest, creative_plan: plan,
      background_audio_enabled: input.backgroundAudioEnabled,
      render_cache: input.animateScenes ? { animate_scenes_enabled: true } : null,
      updated_at: new Date().toISOString(),
    }, { onConflict: "project_id" });
    if (saved.error) throw saved.error;
    return Response.json({ narration: narrationText, manifest, plan, voiceId, renderOptions, references: references.map(({ id, name, description }) => ({ id, name, description })) },
      { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const isFalError = error instanceof FalAudioError && error.confirmedRejection;
    if (narrationMode && (isFalError || (error instanceof ElevenLabsError && (error.status === 402 || error.message === ELEVEN_UNAVAILABLE)))) {
      return Response.json(narrationMode === "generated" ? {
        code: "NARRATION_GENERATION_UNAVAILABLE",
        error: "Voice generation is temporarily unavailable. Upload your recorded narration instead.",
      } : {
        code: "NARRATION_TRANSCRIPTION_UNAVAILABLE",
        error: "Transcription is temporarily unavailable. Your recording is saved. Try again later or continue without voice-over.",
      }, { status: 503, headers: { "Cache-Control": "private, no-store" } });
    }
    return apiError(error);
  }
}
