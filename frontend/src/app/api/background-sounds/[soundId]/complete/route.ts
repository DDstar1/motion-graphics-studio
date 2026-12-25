import { randomUUID } from "node:crypto";
import { adminClient } from "@/lib/server/admin";
import { authenticatedClient } from "@/lib/server/render-auth";
import { BACKGROUND_SOUNDS_TABLE, BACKGROUND_SOUND_CHUNK_SIZE, requireSoundOrigin, soundErrorResponse, soundForClient, soundId,
  SoundRequestError, soundUploadPaths, type BackgroundSoundRow } from "@/lib/server/background-sounds";
import { MAX_BACKGROUND_SOUND_BYTES, normalizeBackgroundAudio } from "@/lib/server/normalize-background-audio";
import { deleteMedia, downloadMediaBounded, uploadMedia } from "@/lib/server/video-storage";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(request: Request, context: { params: Promise<{ soundId: string }> }) {
  let claimed: BackgroundSoundRow | undefined;
  let normalizedPath: string | undefined;
  let ready = false;
  try {
    requireSoundOrigin(request);
    const { client, user } = await authenticatedClient(request);
    const id = soundId((await context.params).soundId);
    const { data, error } = await client.from(BACKGROUND_SOUNDS_TABLE).select("*").eq("id", id).eq("owner_id", user.id).maybeSingle();
    if (error) throw error;
    if (!data) throw new SoundRequestError("Sound upload not found.", 404);
    const sound = data as BackgroundSoundRow;
    if (sound.status === "ready") return Response.json({ sound: await soundForClient(sound) }, { headers: { "Cache-Control": "private, no-store" } });
    if (Date.parse(sound.created_at) < Date.now() - 3600 * 1000)
      throw new SoundRequestError("This upload expired. Upload the sound again.", 409);
    if (sound.status !== "pending") throw new SoundRequestError("This sound is already being processed. Please wait.", 409);
    const db = adminClient();
    const { data: processing, error: claimError } = await db.from(BACKGROUND_SOUNDS_TABLE)
      .update({ status: "processing", processing_started_at: new Date().toISOString() })
      .eq("id", id).eq("owner_id", user.id).eq("status", "pending").select("*").maybeSingle();
    if (claimError) throw claimError;
    if (!processing) throw new SoundRequestError("This upload changed. Refresh your sound library.", 409);
    claimed = processing as BackgroundSoundRow;
    const chunks: Uint8Array[] = [];
    for (let index = 0; index < Math.ceil(claimed.byte_size / BACKGROUND_SOUND_CHUNK_SIZE); index++) {
      const expected = Math.min(BACKGROUND_SOUND_CHUNK_SIZE, claimed.byte_size - index * BACKGROUND_SOUND_CHUNK_SIZE);
      const part = await downloadMediaBounded(`${claimed.upload_path}.part-${index}`, expected);
      if (part.byteLength !== expected) throw new SoundRequestError("The upload is incomplete. Upload the sound again.");
      chunks.push(part);
    }
    const source = Buffer.concat(chunks);
    if (!source.byteLength || source.byteLength > MAX_BACKGROUND_SOUND_BYTES)
      throw new SoundRequestError("Choose an audio file up to 25 MB.");
    const normalized = await normalizeBackgroundAudio(source).catch(error => {
      throw new SoundRequestError(error instanceof Error ? error.message : "This audio file could not be read.");
    });
    // The validated destination is immutable and separate from all upload parts.
    normalizedPath = `r2:audio/background-sounds/${user.id}/${id}/${randomUUID()}.m4a`;
    await uploadMedia(normalizedPath, normalized.bytes, "audio/mp4");
    const { data: completed, error: completeError } = await db.from(BACKGROUND_SOUNDS_TABLE).update({ status: "ready",
      storage_path: normalizedPath, duration: normalized.duration, byte_size: normalized.bytes.byteLength, content_type: "audio/mp4" })
      .eq("id", id).eq("owner_id", user.id).eq("status", "processing").select("*").maybeSingle();
    if (completeError) throw completeError;
    if (!completed) throw new SoundRequestError("This upload changed. Upload the sound again.", 409);
    ready = true;
    await deleteMedia(soundUploadPaths(claimed.upload_path)).catch(() => console.error("Background sound upload cleanup failed", { soundId: id }));
    return Response.json({ sound: await soundForClient(completed as BackgroundSoundRow) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return soundErrorResponse(error, "This sound could not be processed. Please upload it again."); }
  finally {
    if (claimed && !ready) {
      // Release the reserved slot when validation fails. The caller can start a fresh upload.
      await deleteMedia([...soundUploadPaths(claimed.upload_path), normalizedPath].filter((path): path is string => typeof path === "string"))
        .catch(() => console.error("Failed sound upload cleanup failed", { soundId: claimed?.id }));
      await adminClient().from(BACKGROUND_SOUNDS_TABLE).delete().eq("id", claimed.id).eq("owner_id", claimed.owner_id).eq("status", "processing");
    }
  }
}
