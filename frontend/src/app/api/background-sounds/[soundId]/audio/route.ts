import { adminClient } from "@/lib/server/admin";
import { BACKGROUND_SOUNDS_TABLE, soundErrorResponse, soundId, SoundRequestError,
  verifyBackgroundSoundAudio } from "@/lib/server/background-sounds";
import { signedMediaUrl } from "@/lib/server/video-storage";

export const runtime = "nodejs";
export const maxDuration = 60;
type Context = { params: Promise<{ soundId: string }> };

async function audio(request: Request, context: Context) {
  try {
    const id = soundId((await context.params).soundId), query = new URL(request.url).searchParams;
    const owner = query.get("owner") ?? "", expiration = query.get("expires") ?? "";
    if (!/^\d{1,12}$/.test(expiration)
      || !verifyBackgroundSoundAudio(id, owner, Number(expiration), query.get("signature") ?? ""))
      throw new SoundRequestError("Sound preview expired. Refresh your sound library.", 403);
    const range = request.headers.get("range");
    if (range && (range.length > 100 || !/^bytes=(?:\d+-\d*|-\d+)$/.test(range)))
      throw new SoundRequestError("Invalid audio range.", 416);
    const { data: sound, error } = await adminClient().from(BACKGROUND_SOUNDS_TABLE).select("storage_path")
      .eq("id", id).eq("owner_id", owner).eq("status", "ready").maybeSingle();
    if (error) throw error;
    if (!sound?.storage_path?.startsWith(`r2:audio/background-sounds/${owner}/${id}/`))
      throw new SoundRequestError("Sound not found.", 404);
    const method = request.method === "HEAD" ? "HEAD" : "GET";
    const upstream = await fetch(await signedMediaUrl(sound.storage_path, method), { method,
      headers: range ? { Range: range } : undefined, cache: "no-store", redirect: "error", signal: request.signal });
    if (upstream.status === 416) {
      await upstream.body?.cancel();
      return new Response(null, { status: 416, headers: { "Cache-Control": "private, no-store",
        ...(upstream.headers.get("content-range") ? { "Content-Range": upstream.headers.get("content-range")! } : {}) } });
    }
    if (!upstream.ok || ![200, 206].includes(upstream.status)) {
      await upstream.body?.cancel();
      throw new SoundRequestError("Sound preview is temporarily unavailable.", 503);
    }
    const headers = new Headers({ "Content-Type": "audio/mp4", "Cache-Control": "private, no-store",
      "Accept-Ranges": "bytes", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" });
    for (const name of ["content-length", "content-range"]) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }
    // Return the body as a stream. Never buffer an entire sound in this route.
    return new Response(request.method === "HEAD" ? null : upstream.body, { status: upstream.status, headers });
  } catch (error) { return soundErrorResponse(error, "Sound preview is temporarily unavailable."); }
}

export const GET = audio;
export const HEAD = audio;
