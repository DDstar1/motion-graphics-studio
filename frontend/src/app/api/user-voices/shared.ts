import { z } from "zod";
import { authenticatedClient } from "@/lib/server/render-auth";
import { adminClient } from "@/lib/server/admin";
import { generateVoiceTags } from "@/lib/server/voice-tags";
import { initialVastVoiceState } from "@/lib/server/vast-voice";

export const runtime = "nodejs";
export const USER_VOICES_TABLE = "comfyTR_user_voices";
export const USER_VOICE_BUCKET = "comfytr-user-voices";
export const voiceSchema = z.object({
  name: z.string().trim().min(1).max(80),
  voiceDescription: z.string().trim().min(1).max(1000),
  sampleText: z.string().trim().min(1).max(2000),
  language: z.string().trim().min(1).max(40).default("English"),
  seed: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
});

export async function ownerVoice(request: Request, voiceId: string) {
  const { user } = await authenticatedClient(request);
  const { data: voice, error } = await adminClient().from(USER_VOICES_TABLE).select("*").eq("id", voiceId).eq("owner_id", user.id).maybeSingle();
  if (error) throw error;
  if (!voice) throw new Error("VOICE_NOT_FOUND");
  return { user, voice };
}

export async function queueUserVoice(input: z.infer<typeof voiceSchema>, ownerId: string) {
  const db = adminClient();
  const tags = await generateVoiceTags(input.voiceDescription, ownerId);
  const { data: voice, error } = await db.from(USER_VOICES_TABLE).insert({
    owner_id: ownerId, name: input.name, voice_description: input.voiceDescription,
    sample_text: input.sampleText, language: input.language, seed: input.seed, tags,
  }).select("*").single();
  if (error || !voice) throw error ?? new Error("Voice record could not be created.");
  const state = initialVastVoiceState(voice.id);
  const { error: stateError } = await db.from(USER_VOICES_TABLE).update({ runpod_job_id: state, status: "queued" }).eq("id", voice.id);
  if (stateError) throw stateError;
  return { ...voice, runpod_job_id: state, status: "queued" };
}
