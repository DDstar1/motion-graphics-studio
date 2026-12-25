import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { editedMergePlan, type SavedVideoEdit } from "../edited-merge-plan.ts";
import { processorEnabled } from "./video-processor.ts";
import { findClipPlayback, playbackClipFields, playbackEditFields, type ClipPlayback } from "./clip-playback.ts";

/** Clip numbers to draw on the merged video, or null when the project turned them off.
 * Only the video processor draws labels; the in-process fallback merge cannot. */
export function mergeClipLabels(project: { merge_clip_numbers?: boolean | null }, clipNumbers: number[]) {
  return project.merge_clip_numbers !== false && processorEnabled() ? clipNumbers : null;
}

export async function projectPlaybackPlan(
  db: SupabaseClient, owner: string, projectId: string,
  project: Parameters<typeof findClipPlayback>[3],
) {
  const [clips, edits] = await Promise.all([
    db.from("comfyTR_clips").select(`status,continues_previous,${playbackClipFields}`)
      .eq("project_id", projectId).eq("owner_id", owner).order("position"),
    db.from("comfyTR_clip_video_edits").select(playbackEditFields).eq("owner_id", owner).eq("project_id", projectId),
  ]);
  if (clips.error) throw clips.error;
  if (edits.error) throw edits.error;
  const byClip = new Map(edits.data.map(edit => [edit.clip_id, edit]));
  const selectedEdits: SavedVideoEdit[] = [];
  const preparations: ClipPlayback[] = [];
  for (const clip of clips.data) {
    const edit = byClip.get(clip.id);
    if (!clip.video_url?.startsWith("r2:videos/")) {
      if (edit) selectedEdits.push(edit);
      continue;
    }
    const playback = await findClipPlayback(db, owner, clip, project, edit);
    if (playback.prepare) preparations.push(playback);
    if (playback.path !== clip.video_url)
      selectedEdits.push({ ...edit, clip_id: clip.id, source_path: clip.video_url,
        storage_path: playback.path, removed: edit?.removed ?? [], original_duration: edit?.original_duration ?? 0 });
  }
  const narrationPending = clips.data.some(clip => clip.video_url && byClip.get(clip.id)?.source_path !== clip.video_url);
  // Story clip number for each merge source, used for the "Clip N" export label.
  const clipNumbers: number[] = [];
  const plan = editedMergePlan(clips.data, selectedEdits, clipNumbers);
  return { plan, clipNumbers, preparations, narrationPending };
}
