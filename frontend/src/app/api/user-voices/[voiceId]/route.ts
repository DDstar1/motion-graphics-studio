import { requestOrigin } from "@/lib/request-origin";
import { readElevenVoiceState } from "@/lib/server/elevenlabs-voices";
import { z } from "zod";
import { adminClient } from "@/lib/server/admin";
import { advanceVastVoice, type VoiceRow } from "@/lib/server/vast-voice";
import { ownerVoice, USER_VOICE_BUCKET, USER_VOICES_TABLE, voiceSchema } from "../shared";
import { deleteMedia, isR2Media, signedMediaUrl } from "@/lib/server/video-storage";

export const runtime = "nodejs";
const target = { table: USER_VOICES_TABLE, bucket: USER_VOICE_BUCKET };

export async function GET(request: Request, context: { params: Promise<{ voiceId: string }> }) {
  try {
    const { voiceId } = await context.params;
    const { voice } = await ownerVoice(request, voiceId);
    const db = adminClient();
    const current = process.env.VOICE_PROVIDER === "qwen" && voice.runpod_job_id?.startsWith("vast:") && ["queued", "running"].includes(voice.status)
      ? await advanceVastVoice(db, voice as VoiceRow, target) : voice;
    const path = voice.elevenlabs_sync_status === "ready" ? voice.elevenlabs_preview_storage_path ?? current.storage_path : current.storage_path;
    const audioUrl = current.status === "ready" && path
      ? (isR2Media(path) ? await signedMediaUrl(path) : (await db.storage.from(USER_VOICE_BUCKET).createSignedUrl(path, 3600)).data?.signedUrl)
      : undefined;
    return Response.json({ voice: current, audioUrl });
  } catch (error) {
    const status = error instanceof Error && error.message === "VOICE_NOT_FOUND" ? 404 : 401;
    return Response.json({ error: status === 404 ? "Voice not found." : "Your voice is unavailable." }, { status });
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ voiceId: string }> }) {
  try {
    if (request.headers.get("origin") !== requestOrigin(request)) return Response.json({ error: "Same-origin requests required." }, { status: 403 });
    const { voiceId } = await context.params;
    const { voice } = await ownerVoice(request, voiceId);
    if (readElevenVoiceState(voice.runpod_job_id)) return Response.json({ error: "Create a new ElevenLabs design to change this voice. Its existing provider mapping will be preserved." }, { status: 409 });
    const input = voiceSchema.parse(await request.json());
    const db = adminClient();
    const { data, error } = await db.from(USER_VOICES_TABLE).update({
      name: input.name, voice_description: input.voiceDescription, sample_text: input.sampleText,
      language: input.language, seed: input.seed, status: "queued", runpod_job_id: `vast:waiting:${voice.id}:0:0`,
      storage_path: null, completed_at: null, error_message: null,
    }).eq("id", voice.id).eq("owner_id", voice.owner_id).select("*").single();
    if (error || !data) throw error ?? new Error("Voice not found.");
    if (voice.storage_path) {
      if (isR2Media(voice.storage_path)) await deleteMedia([voice.storage_path]);
      else await db.storage.from(USER_VOICE_BUCKET).remove([voice.storage_path]);
    }
    return Response.json({ voice: data });
  } catch (error) {
    return Response.json({ error: error instanceof z.ZodError ? "Enter a name, description, preview script, and seed." : "Your voice could not be updated." }, { status: 400 });
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ voiceId: string }> }) {
  try {
    if (request.headers.get("origin") !== requestOrigin(request)) return Response.json({ error: "Same-origin requests required." }, { status: 403 });
    const { voiceId } = await context.params;
    const { voice } = await ownerVoice(request, voiceId);
    const db = adminClient();
    const eleven = readElevenVoiceState(voice.runpod_job_id);
    if (eleven?.voiceId && eleven.owned) {
      // Provider deletion uses the owner's verified mapping, never a client-supplied ID.
      const key = process.env.ELEVENLABS_API_KEY;
      if (!key) throw new Error("ElevenLabs is unavailable; the voice was kept.");
      const response = await fetch(`https://api.elevenlabs.io/v1/voices/${encodeURIComponent(eleven.voiceId)}`, { method: "DELETE", headers: { "xi-api-key": key }, signal: AbortSignal.timeout(15000) });
      if (!response.ok && response.status !== 404) throw new Error("The ElevenLabs voice could not be deleted; its mapping was kept.");
    }
    if (eleven?.candidates?.length) await deleteMedia(eleven.candidates.map(candidate => candidate.path).filter(Boolean));
    if (voice.storage_path) {
      if (isR2Media(voice.storage_path)) await deleteMedia([voice.storage_path]);
      else await db.storage.from(USER_VOICE_BUCKET).remove([voice.storage_path]);
    }
    const { error } = await db.from(USER_VOICES_TABLE).delete().eq("id", voice.id).eq("owner_id", voice.owner_id);
    if (error) throw error;
    return Response.json({ deleted: true });
  } catch {
    return Response.json({ error: "Your voice could not be deleted." }, { status: 400 });
  }
}