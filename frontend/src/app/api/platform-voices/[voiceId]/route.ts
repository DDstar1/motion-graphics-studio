import { authenticatedClient } from "@/lib/server/render-auth";
import { adminClient } from "@/lib/server/admin";
import { isR2Media, signedMediaUrl } from "@/lib/server/video-storage";

export const runtime = "nodejs";

export async function GET(request: Request, context: { params: Promise<{ voiceId: string }> }) {
  try {
    await authenticatedClient(request);
    const { voiceId } = await context.params;
    const db = adminClient();
    const { data: voice, error } = await db.from("comfyTR_platform_voices")
      .select("id,status,storage_path,elevenlabs_sync_status,elevenlabs_preview_storage_path")
      .eq("id", voiceId).eq("status", "ready").maybeSingle();
    if (error) throw error;
    const path = voice?.elevenlabs_sync_status === "ready" ? voice.elevenlabs_preview_storage_path ?? voice.storage_path : voice?.storage_path;
    if (!path) return Response.json({ error: "Voice preview is unavailable." }, { status: 404 });
    const audioUrl = isR2Media(path)
      ? await signedMediaUrl(path)
      : db.storage.from("comfytr-platform-voices").getPublicUrl(path).data.publicUrl;
    if (!audioUrl) throw new Error("Voice preview could not be opened.");
    return Response.json({ audioUrl }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const unauthorized = error instanceof Error && error.message === "AUTH_REQUIRED";
    return Response.json({ error: unauthorized ? "Sign in to preview platform voices." : "Voice preview is unavailable." }, { status: unauthorized ? 401 : 503 });
  }
}
