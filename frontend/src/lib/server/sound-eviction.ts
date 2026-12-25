import "server-only";
import { adminClient } from "./admin.ts";
import { soundObjectPaths, type FreedSound } from "./sound-paths.ts";
import { deleteMedia, narrationPreviewPaths } from "./video-storage.ts";

export async function deleteSoundObjects(owner: string, sound: FreedSound) {
  const previews = await narrationPreviewPaths(owner, sound.id).catch(() => []);
  await deleteMedia([...soundObjectPaths(sound), ...previews]);
}

/**
 * The sound library holds 100 sounds. When it is full, the oldest ElevenLabs narration/dialogue
 * sounds that no clip, edit or recent dialogue job uses are removed to make room.
 * Uploads and music are never removed. Failure only means the usual "library full"
 * message, so callers never lose work because of this step.
 */
export async function makeRoomForGeneratedSounds(owner: string, room = 1) {
  const { data, error } = await adminClient().rpc("comfyTR_evict_generated_sounds", { p_owner: owner, p_room: room });
  if (error) { console.error("Sound library clean-up failed", { message: error.message }); return 0; }
  const freed = (data ?? []) as FreedSound[];
  for (const sound of freed)
    await deleteSoundObjects(owner, sound).catch(() => console.error("Freed sound cleanup failed", { soundId: sound.id }));
  return freed.length;
}
