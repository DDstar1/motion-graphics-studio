import { z } from "zod";
import { authenticatedClient } from "@/lib/server/render-auth";
import { publicVideoUrl } from "@/lib/server/video-storage";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const { client, user } = await authenticatedClient(request);
    const path = z.string().min(1).max(1024).parse(new URL(request.url).searchParams.get("path"));
    if (!path.startsWith("r2:videos/"))
      return Response.json({ error: "Video not found." }, { status: 404 });
    // A signed result is only issued when the requesting account has a clip
    // that points at this exact object. Showcase copies can safely reuse one
    // immutable R2 object without exposing it to unrelated accounts.
    const { data: clip, error } = await client.from("comfyTR_clips")
      .select("id").eq("owner_id", user.id).eq("video_url", path).maybeSingle();
    if (error) throw error;
    if (!clip) {
      const { data: asset, error: assetError } = await client.from("comfyTR_clip_video_assets")
        .select("id").eq("owner_id", user.id).eq("storage_path", path).eq("state", "active").maybeSingle();
      if (assetError) throw assetError;
      if (!asset) return Response.json({ error: "Video not found." }, { status: 404 });
    }
    const url = await publicVideoUrl(client, path);
    return Response.json({ url }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const unauthorized = error instanceof Error && error.message === "AUTH_REQUIRED";
    return Response.json({ error: unauthorized ? "Sign in to view this video." : "Video unavailable." }, { status: unauthorized ? 401 : 400 });
  }
}
