import { isShowcaseExampleKey, signedShowcasePreview } from "@/lib/server/showcase/examples";
import { publicVideoUrl } from "@/lib/server/video-storage";
import { adminClient } from "@/lib/server/admin";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const slug = requestUrl.searchParams.get("slug");
  const clip = Number(requestUrl.searchParams.get("clip") ?? "1");
  if (!isShowcaseExampleKey(slug) || !Number.isInteger(clip) || clip < 0 || clip > 12)
    return new Response("Not found", { status: 404 });
  const path = await signedShowcasePreview(slug, clip);
  if (!path) return new Response("Preview unavailable", { status: 404 });
  const videoUrl = await publicVideoUrl(adminClient(), path);
  return Response.redirect(videoUrl, 302);
}
