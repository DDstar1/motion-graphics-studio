import "server-only";
import { z } from "zod";
import { apiError, authorizedProject, checkOrigin } from "../shared";
import { BACKGROUND_SOUNDS_TABLE, clearAbandonedSoundUploads, BACKGROUND_SOUND_CHUNK_SIZE } from "@/lib/server/background-sounds";
import { normalizeBackgroundAudio } from "@/lib/server/normalize-background-audio";
import { uploadMedia, downloadMediaBounded, deleteMedia, signedMediaUrl } from "@/lib/server/video-storage";
import { soundUploadPaths } from "@/lib/server/sound-paths";
import { makeRoomForGeneratedSounds } from "@/lib/server/sound-eviction";

export const runtime = "nodejs";
export const maxDuration = 120;
const maxBytes = 25 * 1024 * 1024;
const reserve = z.object({ action: z.literal("reserve"), projectId: z.uuid(), name: z.string().trim().min(1).max(100), byteSize: z.number().int().min(1).max(maxBytes) }).strict();
const complete = z.object({ action: z.literal("complete"), projectId: z.uuid(), soundId: z.uuid() }).strict();
const scope = z.object({ projectId: z.uuid(), soundId: z.uuid() });

async function ownedUpload(request: Request, projectId: string, soundId: string) {
  const context = await authorizedProject(request, projectId);
  const { data: sound, error } = await context.db.from(BACKGROUND_SOUNDS_TABLE).select("*")
    .eq("id", soundId).eq("owner_id", context.user.id).maybeSingle();
  if (error) throw error;
  if (!sound || Date.now() - Date.parse(sound.created_at) > 3600000) throw new Error("This narration upload has expired. Choose the file again.");
  const metadata = JSON.parse(Buffer.from(await downloadMediaBounded(`${sound.upload_path}.scope.json`, 1024)).toString());
  if (metadata.projectId !== projectId) throw new Error("This audio upload belongs to another project.");
  return { ...context, sound };
}

export async function POST(request: Request) {
  try {
    checkOrigin(request);
    const input = z.union([reserve, complete]).parse(await request.json());
    if (input.action === "reserve") {
      const { db, user } = await authorizedProject(request, input.projectId);
      await clearAbandonedSoundUploads(db, user.id);
      await makeRoomForGeneratedSounds(user.id).catch(() => {});
      const id = crypto.randomUUID();
      const { data, error } = await db.rpc("comfyTR_reserve_background_sound", { p_owner: user.id, p_id: id, p_name: input.name,
        p_byte_size: input.byteSize, p_content_type: "application/octet-stream" });
      if (error) throw error;
      if (!data) {
        const { count } = await db.from(BACKGROUND_SOUNDS_TABLE).select("id", { count: "exact", head: true })
          .eq("owner_id", user.id).neq("status", "ready");
        const message = (count ?? 0) >= 5
          ? "You have too many uploads in progress. Wait for them to finish or remove one."
          : "Your audio library is full. Remove an unused sound before uploading.";
        throw new Error(message);
      }
      const path = `r2:audio/background-uploads/${user.id}/${id}/source`;
      await uploadMedia(`${path}.scope.json`, Buffer.from(JSON.stringify({ projectId: input.projectId })), "application/json");
      return Response.json({ soundId: id, chunkSize: BACKGROUND_SOUND_CHUNK_SIZE });
    }
    const { db, user, sound } = await ownedUpload(request, input.projectId, input.soundId);
    if (sound.status === "ready") return Response.json({ sound: { id: sound.id, name: sound.name, duration: sound.duration, audioUrl: await signedMediaUrl(sound.storage_path) } });
    const claim = await db.from(BACKGROUND_SOUNDS_TABLE).update({ status: "processing", processing_started_at: new Date().toISOString() })
      .eq("id", sound.id).eq("owner_id", user.id).eq("status", "pending").select("id").maybeSingle();
    if (claim.error) throw claim.error;
    if (!claim.data) return Response.json({ error: "This narration is already being processed." }, { status: 409 });
    try {
      const chunks: Uint8Array[] = [];
      for (let offset = 0, index = 0; offset < sound.byte_size; offset += BACKGROUND_SOUND_CHUNK_SIZE, index++) {
        const expected = Math.min(BACKGROUND_SOUND_CHUNK_SIZE, sound.byte_size - offset);
        const bytes = await downloadMediaBounded(`${sound.upload_path}.part-${index}`, expected);
        if (bytes.byteLength !== expected) throw new Error("The audio upload is incomplete. Choose the file again.");
        chunks.push(bytes);
      }
      const normalized = await normalizeBackgroundAudio(Buffer.concat(chunks));
      if (normalized.duration > 300) throw new Error("Narration must be five minutes or shorter.");
      const storagePath = `r2:audio/background-sounds/${user.id}/${sound.id}/uploaded-narration.m4a`;
      await uploadMedia(storagePath, normalized.bytes, "audio/mp4");
      const saved = await db.from(BACKGROUND_SOUNDS_TABLE).update({ status: "ready", storage_path: storagePath,
        duration: normalized.duration, byte_size: normalized.bytes.byteLength, content_type: "audio/mp4" })
        .eq("id", sound.id).eq("owner_id", user.id);
      if (saved.error) throw saved.error;
      // Retain scope metadata briefly so completion can safely be retried.
      await deleteMedia(soundUploadPaths(sound.upload_path).filter(path => !path.endsWith(".scope.json"))).catch(() => undefined);
      return Response.json({ sound: { id: sound.id, name: sound.name, duration: normalized.duration, audioUrl: await signedMediaUrl(storagePath) } });
    } catch (error) {
      await db.from(BACKGROUND_SOUNDS_TABLE).update({ status: "pending", processing_started_at: null }).eq("id", sound.id).eq("owner_id", user.id).eq("status", "processing");
      throw error;
    }
  } catch (error) { return apiError(error); }
}

export async function PUT(request: Request) {
  try {
    checkOrigin(request);
    const query = new URL(request.url).searchParams;
    const { projectId, soundId } = scope.parse(Object.fromEntries(query));
    const index = z.coerce.number().int().min(0).max(8).parse(query.get("index"));
    const { sound } = await ownedUpload(request, projectId, soundId);
    const expected = Math.min(BACKGROUND_SOUND_CHUNK_SIZE, sound.byte_size - index * BACKGROUND_SOUND_CHUNK_SIZE);
    if (sound.status !== "pending" || expected <= 0) throw new Error("This narration upload is no longer accepting audio.");
    const reader = request.body?.getReader();
    if (!reader) throw new Error("Choose an audio file to upload.");
    const chunks: Uint8Array[] = []; let size = 0;
    while (true) {
      const next = await reader.read(); if (next.done) break;
      size += next.value.byteLength;
      if (size > expected) { await reader.cancel(); return Response.json({ error: "Audio chunk is too large." }, { status: 413 }); }
      chunks.push(next.value);
    }
    if (size !== expected) throw new Error("The audio upload is incomplete. Try again.");
    await uploadMedia(`${sound.upload_path}.part-${index}`, Buffer.concat(chunks), "application/octet-stream");
    return Response.json({ uploaded: true });
  } catch (error) { return apiError(error); }
}

export async function DELETE(request: Request) {
  try {
    checkOrigin(request);
    const { projectId, soundId } = scope.parse(await request.json());
    const { db, user, sound } = await ownedUpload(request, projectId, soundId);
    const removed = await db.from(BACKGROUND_SOUNDS_TABLE).delete()
      .eq("id", sound.id).eq("owner_id", user.id).eq("status", "pending").select("id").maybeSingle();
    if (removed.error) throw removed.error;
    if (!removed.data) return Response.json({ error: "This recording is already saved or being processed." }, { status: 409 });
    await deleteMedia(soundUploadPaths(sound.upload_path)).catch(() => undefined);
    return Response.json({ removed: true });
  } catch (error) { return apiError(error); }
}
