import { adminClient } from "@/lib/server/admin";
import { readElevenVoiceState } from "@/lib/server/elevenlabs-voices";
import { elevenConfigured, elevenModels, elevenSubscription, elevenVoices } from "@/lib/server/elevenlabs";
import { elevenError, elevenOwner } from "./shared";
export const runtime = "nodejs";
export async function GET(request: Request) {
  try {
    await elevenOwner(request);
    if (!elevenConfigured()) return Response.json({ configured: false }, { headers: { "Cache-Control": "private, no-store" } });
    const [subscription, voices] = await Promise.all([elevenSubscription(), elevenVoices()]);
    const db = adminClient();
    const [catalog, personal] = await Promise.all([
      db.from("comfyTR_platform_voices").select("id,name,voice_description").eq("status", "ready"),
      db.from("comfyTR_user_voices").select("runpod_job_id,voice_description").eq("status", "ready").order("completed_at", {ascending:true}),
    ]);
    if (catalog.error) throw catalog.error;
    if (personal.error) throw personal.error;
    const platformVoices = (catalog.data ?? []).map(voice => {
      const mapped = (personal.data ?? []).find(row => row.voice_description === voice.voice_description && readElevenVoiceState(row.runpod_job_id)?.platformVoiceId === voice.id);
      const state = readElevenVoiceState(mapped?.runpod_job_id);
      // A provider-side deletion must not keep advertising a stale mapping.
      return { id: voice.id, name: voice.name, description: voice.voice_description,
        elevenVoiceId: voices.some((item: { id: string }) => item.id === state?.voiceId) ? state?.voiceId : undefined };
    });
    return Response.json({ configured: true, subscription, voices, platformVoices, models: elevenModels }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return elevenError(error); }
}
