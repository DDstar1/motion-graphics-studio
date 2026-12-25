import type { SupabaseClient } from "@supabase/supabase-js";
import { publicVideoForClient } from "./video-links.ts";

const VIDEO_TABLE = "comfyTR_ai_edit_videos";
const SECTION_TABLE = "comfyTR_ai_edit_sections";

export type PersistedVideo = {
  id: string;
  name: string;
  storagePath: string;
  playbackUrl: string;
  duration: number;
  width: number;
  height: number;
  fps: number;
  totalFrames: number;
  clipId: string | null;
  /** The latest generation for this video: in progress, failed, or waiting for review. */
  edit: PersistedEdit | null;
};

export type PersistedEdit = {
  jobId: string;
  status: string;
  createdAt: string;
  error: string | null;
  /** Set once a finished edit is waiting to be accepted or discarded. */
  candidateUrl: string | null;
};

export type PersistedSection = {
  id: string;
  videoId: string;
  startFrame: number;
  endFrame: number;
  text: string;
  expandedPrompt: string;
};

export async function loadAiEditData(
  client: SupabaseClient,
  ownerId: string,
  projectId: string,
): Promise<{ videos: PersistedVideo[]; sections: PersistedSection[] }> {
  const [videosResult, sectionsResult] = await Promise.all([
    client.from(VIDEO_TABLE).select("*").eq("project_id", projectId).eq("owner_id", ownerId).order("created_at"),
    client.from(SECTION_TABLE).select("*").eq("project_id", projectId).eq("owner_id", ownerId).order("created_at"),
  ]);
  if (videosResult.error) throw videosResult.error;
  if (sectionsResult.error) throw sectionsResult.error;

  const clipIds = (videosResult.data ?? []).map((row) => row.clip_id).filter(Boolean).map(String);
  const [clipsResult, jobsResult] = clipIds.length ? await Promise.all([
    client.from("comfyTR_clips").select("id,video_url").in("id", clipIds),
    client.from("comfyTR_render_jobs").select("id,clip_id,status,error_message,created_at")
      .in("clip_id", clipIds).eq("owner_id", ownerId).order("created_at", { ascending: false }).limit(50),
  ]) : [{ data: [], error: null }, { data: [], error: null }];
  if (clipsResult.error) throw clipsResult.error;
  if (jobsResult.error) throw jobsResult.error;
  const editFor = (clipId: string | null): PersistedEdit | null => {
    if (!clipId) return null;
    const job = (jobsResult.data ?? []).find((row) => String(row.clip_id) === clipId);
    if (!job) return null;
    const clip = (clipsResult.data ?? []).find((row) => String(row.id) === clipId);
    const path = clip?.video_url ? String(clip.video_url) : null;
    return {
      jobId: String(job.id), status: String(job.status), createdAt: String(job.created_at),
      error: job.error_message ? String(job.error_message) : null,
      candidateUrl: job.status === "completed" && path ? publicVideoForClient(client, path) : null,
    };
  };

  const videos: PersistedVideo[] = (videosResult.data ?? []).map((row) => ({
    id: String(row.id),
    name: String(row.name),
    storagePath: String(row.storage_path),
    playbackUrl: publicVideoForClient(client, String(row.storage_path)),
    duration: Number(row.duration),
    width: Number(row.width),
    height: Number(row.height),
    fps: Number(row.fps),
    totalFrames: Number(row.total_frames),
    clipId: row.clip_id ? String(row.clip_id) : null,
    edit: editFor(row.clip_id ? String(row.clip_id) : null),
  }));

  const sections: PersistedSection[] = (sectionsResult.data ?? []).map((row) => ({
    id: String(row.id),
    videoId: String(row.video_id),
    startFrame: Number(row.start_frame),
    endFrame: Number(row.end_frame),
    text: String(row.text ?? ""),
    expandedPrompt: String(row.expanded_prompt ?? ""),
  }));

  return { videos, sections };
}

export async function saveAiEditSections(
  client: SupabaseClient,
  ownerId: string,
  projectId: string,
  sections: PersistedSection[],
) {
  const { data: existing, error: fetchError } = await client
    .from(SECTION_TABLE).select("id").eq("project_id", projectId).eq("owner_id", ownerId);
  if (fetchError) throw fetchError;

  const existingIds = new Set((existing ?? []).map((row) => String(row.id)));
  const currentIds = new Set(sections.map((s) => s.id));

  const removed = [...existingIds].filter((id) => !currentIds.has(id));
  if (removed.length) {
    const { error } = await client.from(SECTION_TABLE).delete().in("id", removed);
    if (error) throw error;
  }

  const toUpsert = sections.map((s) => ({
    id: s.id,
    video_id: s.videoId,
    project_id: projectId,
    owner_id: ownerId,
    start_frame: s.startFrame,
    end_frame: s.endFrame,
    text: s.text,
    expanded_prompt: s.expandedPrompt,
    updated_at: new Date().toISOString(),
  }));

  if (toUpsert.length) {
    const { error } = await client.from(SECTION_TABLE).upsert(toUpsert, { onConflict: "id" });
    if (error) throw error;
  }
}

/** The playable link for a finished edit, or null once it was accepted or discarded. */
export async function loadAiEditCandidate(client: SupabaseClient, clipId: string) {
  const { data, error } = await client.from("comfyTR_clips").select("video_url").eq("id", clipId).maybeSingle();
  if (error) throw error;
  return data?.video_url ? publicVideoForClient(client, String(data.video_url)) : null;
}
