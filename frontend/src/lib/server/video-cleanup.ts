import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { playbackProjectFields } from "./clip-playback.ts";
import { mergeClipLabels, projectPlaybackPlan } from "./project-playback.ts";
import { mergeFingerprint } from "@/lib/edited-merge-plan";
import { deleteVideos, isR2Video, listR2VideoPaths, r2VideoPath, videoModifiedAt, videoObjectKey } from "@/lib/server/video-storage";

const ASSETS = "comfyTR_clip_video_assets";

// A merged export is named after its ordered sources, so an export whose name
// differs from the project's current sources is out of date.
export function exportFileName(sources: string[]) {
  return `${createHash("sha256").update(JSON.stringify(sources)).digest("hex")}.mp4`;
}

// Deletes replaced (archived) clip videos: the files and then their rows.
// Network Volume cache keys are not customer files and are left in place.
export async function purgeReplacedVideos(admin: SupabaseClient, filter: { clipIds?: string[] } = {}) {
  let query = admin.from(ASSETS).select("id,storage_path").eq("state", "archived").limit(1000);
  if (filter.clipIds) query = query.in("clip_id", filter.clipIds);
  const { data, error } = await query;
  if (error) throw error;
  if (!data?.length) return 0;
  const files = data.map((row) => String(row.storage_path)).filter((path) => !path.startsWith("comfytr-cache/"));
  if (files.length) await deleteVideos(admin, files);
  const { error: deleteError } = await admin.from(ASSETS).delete().in("id", data.map((row) => row.id));
  if (deleteError) throw deleteError;
  return data.length;
}

// Deletes a project's merged exports except the one matching its current clips.
// A project that cannot be merged right now, or no longer exists, keeps none.
export async function purgeStaleExports(admin: SupabaseClient, ownerId: string, projectId: string) {
  const folder = `${ownerId}/${projectId}/exports/`;
  const exports = await listR2VideoPaths(folder);
  if (!exports.length) return 0;
  const { data: project, error } = await admin.from("comfyTR_projects").select(`merge_clip_numbers,${playbackProjectFields}`)
    .eq("id", projectId).eq("owner_id", ownerId).maybeSingle();
  if (error) throw error;
  let current: string | null = null;
  if (project) {
    try {
      const { plan, clipNumbers } = await projectPlaybackPlan(admin, ownerId, projectId, project);
      current = r2VideoPath(`${folder}${exportFileName(mergeFingerprint(plan, mergeClipLabels(project, clipNumbers)))}`);
    } catch { return 0; }
  }
  // A new render may complete while a partial export is downloading.
  const candidates = exports.filter((path) => path !== current);
  const aged = await Promise.all(candidates.map(async path => ({ path, modified: await videoModifiedAt(path) })));
  const stale = aged.filter(item => item.modified < Date.now() - 24 * 60 * 60 * 1000).map(item => item.path);
  if (stale.length) await deleteVideos(admin, stale);
  return stale.length;
}

// Best effort after a clip's video changes: a failure here must never fail the
// render or regeneration that triggered it; the hourly sweep retries.
export async function cleanupAfterVideoChange(admin: SupabaseClient, ownerId: string, projectId: string, clipIds: string[]) {
  try {
    await purgeReplacedVideos(admin, { clipIds });
    await purgeStaleExports(admin, ownerId, projectId);
  } catch (error) {
    console.error("Video cleanup deferred", error instanceof Error ? error.message : error);
  }
}

// Removes every replaced video and every out-of-date export.
export async function sweepVideos(admin: SupabaseClient) {
  let replaced = 0;
  for (let batch = await purgeReplacedVideos(admin); batch > 0; batch = await purgeReplacedVideos(admin))
    replaced += batch;
  const projects = new Set<string>();
  const editedProjects = new Map<string, string[]>();
  const playbackVariants: string[] = [];
  for (const path of await listR2VideoPaths("")) {
    if (!isR2Video(path)) continue;
    const [ownerId, projectId, folder] = videoObjectKey(path).split("/");
    if (folder === "playback") playbackVariants.push(path);
    if (folder === "exports" && ownerId && projectId) projects.add(`${ownerId}/${projectId}`);
    if (folder === "edits" && ownerId && projectId) {
      const key = `${ownerId}/${projectId}`;
      editedProjects.set(key, [...(editedProjects.get(key) ?? []), path]);
    }
  }
  let exports = 0;
  for (const project of projects) {
    const [ownerId, projectId] = project.split("/");
    exports += await purgeStaleExports(admin, ownerId, projectId);
  }
  let edited = 0;
  // One query per 100 edited projects instead of one per project.
  const keepByProject = new Map<string, Set<string>>();
  const projectIds = [...editedProjects.keys()].map(key => key.split("/")[1]);
  for (let index = 0; index < projectIds.length; index += 100) {
    const { data: current, error } = await admin.from("comfyTR_clip_video_edits").select("owner_id,project_id,storage_path")
      .in("project_id", projectIds.slice(index, index + 100));
    if (error) throw error;
    for (const row of current ?? []) {
      const key = `${row.owner_id}/${row.project_id}`;
      if (!keepByProject.has(key)) keepByProject.set(key, new Set());
      keepByProject.get(key)!.add(String(row.storage_path));
    }
  }
  for (const [project, paths] of editedProjects) {
    const keep = keepByProject.get(project) ?? new Set<string>();
    const stale = paths.filter(path => {
      const timestamp = path.split("/").at(-1)?.match(/^(\d{13})-[a-f0-9-]+\.mp4$/)?.[1];
      return timestamp && Number(timestamp) < Date.now() - 24 * 60 * 60 * 1000 && !keep.has(path);
    });
    if (stale.length) { await deleteVideos(admin, stale); edited += stale.length; }
  }
  let playback = 0;
  for (let index = 0; index < playbackVariants.length; index += 30) {
    const dated = await Promise.all(playbackVariants.slice(index, index + 30)
      .map(async path => ({ path, modified: await videoModifiedAt(path) })));
    const expired = dated.filter(item => item.modified < Date.now() - 7 * 24 * 60 * 60 * 1000).map(item => item.path);
    if (expired.length) { await deleteVideos(admin, expired); playback += expired.length; }
  }
  return { replaced, exports, edited, playback };
}
