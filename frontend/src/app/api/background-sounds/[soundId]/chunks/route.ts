import { authenticatedClient } from "@/lib/server/render-auth";
import { BACKGROUND_SOUNDS_TABLE, BACKGROUND_SOUND_CHUNK_SIZE, requireSoundOrigin, soundErrorResponse,
  soundId, SoundRequestError } from "@/lib/server/background-sounds";
import { uploadMedia } from "@/lib/server/video-storage";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function PUT(request: Request, context: { params: Promise<{ soundId: string }> }) {
  try {
    requireSoundOrigin(request);
    const { client, user } = await authenticatedClient(request);
    const id = soundId((await context.params).soundId);
    const rawIndex = new URL(request.url).searchParams.get("index");
    if (!rawIndex || !/^[0-8]$/.test(rawIndex)) throw new SoundRequestError("Invalid sound upload part.");
    const index = Number(rawIndex);
    const { data: sound, error } = await client.from(BACKGROUND_SOUNDS_TABLE).select("upload_path,byte_size,status,created_at")
      .eq("id", id).eq("owner_id", user.id).maybeSingle();
    if (error) throw error;
    if (!sound) throw new SoundRequestError("Sound upload not found.", 404);
    if (sound.status !== "pending") throw new SoundRequestError("This upload is already being processed.", 409);
    if (Date.parse(sound.created_at) < Date.now() - 3600 * 1000)
      throw new SoundRequestError("This upload expired. Upload the sound again.", 409);
    const expected = Math.min(BACKGROUND_SOUND_CHUNK_SIZE, sound.byte_size - index * BACKGROUND_SOUND_CHUNK_SIZE);
    if (expected <= 0) throw new SoundRequestError("Invalid sound upload part.");
    const reader = request.body?.getReader();
    if (!reader) throw new SoundRequestError("The sound upload part is empty.");
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > expected) {
          await reader.cancel();
          throw new SoundRequestError("The sound upload part exceeds its expected size.");
        }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    if (length !== expected) throw new SoundRequestError("The sound upload part is incomplete. Please try again.");
    await uploadMedia(`${sound.upload_path}.part-${index}`, Buffer.concat(chunks, length), "application/octet-stream");
    return Response.json({ index, received: length }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return soundErrorResponse(error, "This sound upload part could not be saved. Please try again."); }
}
