import { requestOrigin } from "@/lib/request-origin";
import { isPlatformElevenReceipt } from "@/lib/platform-eleven-voices";
import { authenticatedClient } from "@/lib/server/render-auth";
import { adminClient } from "@/lib/server/admin";
import { queueUserVoice, USER_VOICE_BUCKET, USER_VOICES_TABLE, voiceSchema } from "./shared";
import { advanceVastVoice, type VoiceRow } from "@/lib/server/vast-voice";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const { user } = await authenticatedClient(request);
    const { data, error } = await adminClient().from(USER_VOICES_TABLE).select("*").eq("owner_id", user.id).order("created_at", { ascending: false });
    if (error) throw error;
    const voices = await Promise.all((data ?? []).filter(voice => !isPlatformElevenReceipt(voice.runpod_job_id)).map(async (voice) => process.env.VOICE_PROVIDER === "qwen" && voice.runpod_job_id?.startsWith("vast:") && ["queued", "running"].includes(voice.status) ? advanceVastVoice(adminClient(), voice as VoiceRow, { table: USER_VOICES_TABLE, bucket: USER_VOICE_BUCKET }) : voice));
    return Response.json({ voices }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error && error.message === "AUTH_REQUIRED" ? "Sign in to manage your voices." : "Your voices are unavailable." }, { status: 401 });
  }
}

export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") !== requestOrigin(request)) return Response.json({ error: "Same-origin requests required." }, { status: 403 });
    const { user } = await authenticatedClient(request);
    const input = voiceSchema.parse(await request.json());
    const voice = await queueUserVoice(input, user.id);
    return Response.json({ voice }, { status: 202 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Voice creation failed.";
    return Response.json({ error: message === "AUTH_REQUIRED" ? "Sign in to create a voice." : message }, { status: message === "AUTH_REQUIRED" ? 401 : 400 });
  }
}