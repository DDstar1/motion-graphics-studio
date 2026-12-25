import { z } from "zod";
import { adminClient } from "@/lib/server/admin";
import { authenticatedClient } from "@/lib/server/render-auth";
import { BACKGROUND_SOUNDS_TABLE, requireSoundOrigin, soundErrorResponse, soundForClient, soundId,
  SoundRequestError, soundUploadPaths, type BackgroundSoundRow } from "@/lib/server/background-sounds";
import { deleteMedia, narrationPreviewPaths } from "@/lib/server/video-storage";

export const runtime = "nodejs";
type Context = { params: Promise<{ soundId: string }> };
const renameSchema = z.object({ name: z.string().trim().min(1).max(100) }).strict();

export async function GET(request: Request, context: Context) {
  try {
    const { client, user } = await authenticatedClient(request);
    const id = soundId((await context.params).soundId);
    const { data, error } = await client.from(BACKGROUND_SOUNDS_TABLE).select("*").eq("id", id).eq("owner_id", user.id)
      .eq("status", "ready").maybeSingle();
    if (error) throw error;
    if (!data) throw new SoundRequestError("Sound not found.", 404);
    return Response.json({ sound: await soundForClient(data as BackgroundSoundRow) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return soundErrorResponse(error, "Sound preview is temporarily unavailable."); }
}

export async function PATCH(request: Request, context: Context) {
  try {
    requireSoundOrigin(request);
    const { user } = await authenticatedClient(request);
    const id = soundId((await context.params).soundId);
    const input = renameSchema.parse(await request.json());
    const { data, error } = await adminClient().from(BACKGROUND_SOUNDS_TABLE).update({ name: input.name })
      .eq("id", id).eq("owner_id", user.id).eq("status", "ready").select("*").maybeSingle();
    if (error) throw error;
    if (!data) throw new SoundRequestError("Sound not found.", 404);
    return Response.json({ sound: await soundForClient(data as BackgroundSoundRow) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return soundErrorResponse(error, "This sound could not be renamed. Please try again."); }
}

export async function DELETE(request: Request, context: Context) {
  try {
    requireSoundOrigin(request);
    const { user } = await authenticatedClient(request);
    const id = soundId((await context.params).soundId);
    const { data, error } = await adminClient().rpc("comfyTR_delete_background_sound", { p_owner: user.id, p_sound: id });
    if (error) {
      if (error.message === "SOUND_IN_USE") throw new SoundRequestError("Remove this sound from your video edits before deleting it from the library.", 409);
      if (error.message === "SOUND_PROCESSING") throw new SoundRequestError("This sound is still being processed. Please try again shortly.", 409);
      throw error;
    }
    const deleted = Array.isArray(data) ? data[0] : undefined;
    if (!deleted) throw new SoundRequestError("Sound not found.", 404);
    // Saved exports remain immutable. The RPC protects editable references before removing a library asset.
    const narrationArtifacts = typeof deleted.storage_path === "string" && deleted.storage_path.includes("/elevenlabs-narration-")
      ? ["narration-manifest.json", "source.mp3", "alignment.json"].map(name => deleted.storage_path.slice(0, deleted.storage_path.lastIndexOf("/") + 1) + name) : [];
    const previewPaths = await narrationPreviewPaths(user.id, id).catch(() => []);
    await deleteMedia([deleted.storage_path, ...soundUploadPaths(deleted.upload_path), ...narrationArtifacts, ...previewPaths].filter((path): path is string => typeof path === "string"))
      .catch(() => console.error("Background sound object cleanup failed", { soundId: id }));
    return Response.json({ deleted: true }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return soundErrorResponse(error, "This sound could not be deleted. Please try again."); }
}
