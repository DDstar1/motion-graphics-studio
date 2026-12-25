import { z } from "zod";
import { authenticatedClient } from "@/lib/server/render-auth";
import { ownedClipPlayback } from "@/lib/server/clip-playback";
import { signedVideoDownload } from "@/lib/server/video-storage";

export const runtime = "nodejs";
export async function GET(request: Request) {
  try {
    const { client, user } = await authenticatedClient(request);
    const clipId = z.uuid().parse(new URL(request.url).searchParams.get("clipId"));
    const clip = await ownedClipPlayback(client, user.id, clipId);
    if (!clip) return Response.json({ error: "Video not found." }, { status: 404 });
    const { path } = clip.playback;
    await clip.playback.prepare?.();
    if (!path.startsWith("r2:videos/")) return Response.json({ error: "This video does not support direct download." }, { status: 409 });
    const filename = `${String(clip.title).replace(/[^a-z0-9-]/gi, "-").slice(0, 100)}.mp4`;
    return Response.json({ url: await signedVideoDownload(path, filename), filename }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const auth = error instanceof Error && error.message === "AUTH_REQUIRED";
    return Response.json({ error: auth ? "Sign in to download this video." : "Download is unavailable. Please try again." }, { status: auth ? 401 : 400 });
  }
}
