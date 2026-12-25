import { z } from "zod";
import { authenticatedClient } from "@/lib/server/render-auth";
import { ownedClipPlayback } from "@/lib/server/clip-playback";
import { publicVideoUrl } from "@/lib/server/video-storage";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(request: Request) {
  try {
    const { client, user } = await authenticatedClient(request);
    const query = new URL(request.url).searchParams;
    const clipId = z.uuid().parse(query.get("clipId"));
    const soundtrack = z.enum(["minimax", "elevenlabs"]).optional().parse(query.get("soundtrack") ?? undefined);
    const subtitles = z.enum(["on", "off", "legacy"]).optional().parse(query.get("subtitles") ?? undefined);
    const result = await ownedClipPlayback(client, user.id, clipId, {
      soundtrack, subtitles: subtitles === "on" ? true : subtitles === "off" ? false : subtitles,
    });
    if (!result) return Response.json({ error: "Video not found." }, { status: 404 });
    await result.playback.prepare?.();
    return Response.json({ videoUrl: await publicVideoUrl(client, result.playback.path) },
      { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const auth = error instanceof Error && error.message === "AUTH_REQUIRED";
    return Response.json({ error: auth ? "Sign in to play this clip." : "Could not prepare playback. Try again." },
      { status: auth ? 401 : 409 });
  }
}
