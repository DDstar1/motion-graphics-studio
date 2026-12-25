import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isR2Media, publicMediaUrl } from "@/lib/server/video-storage";

import { adminClient } from "@/lib/server/admin";
import { internalRenderHeaders } from "@/lib/server/internal-render";
import { loadAccountProject } from "@/lib/project-store";
import { assembleH3Workflow } from "@/lib/render-workflow";
import type { ReferenceImage } from "@/lib/studio-model";
import { REFERENCE_BUCKET, REFERENCE_TABLE } from "@/lib/supabase";

// A full-story run is driven by the server: starting a run, every completed
// clip and every failed clip advance it here, so the story keeps rendering
// after the customer closes the page. The page only follows the active job.

const RUNS = "comfyTR_story_runs";
const CLIPS = "comfyTR_clips";
const JOBS = "comfyTR_render_jobs";
const RUN_FIELDS = "id,gpu_rental_id,status,next_position,active_clip_id,stop_requested,error_message,selected_clip_ids,created_at,updated_at,completed_at";

export type StoryStep =
  | { action: "idle"; run: null }
  | { action: "waiting"; run: Record<string, unknown>; activeJobId: string; clipId: string }
  | { action: "render"; run: Record<string, unknown>; clipId: string }
  | { action: "paused_funds" | "stopped" | "failed" | "completed"; run: Record<string, unknown> };

async function activeJob(db: SupabaseClient, projectId: string) {
  const { data, error } = await db.from(JOBS).select("id,clip_id,status")
    .eq("project_id", projectId).in("status", ["submitting", "queued", "running"])
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  return data;
}

// Decides the run's next step. `db` may be the customer's client (RLS) or the
// service client; ownerId is always checked explicitly.
function rentalPauseMessage(message:string) {
  const shortfall=message.match(/INSUFFICIENT_FUNDS:(\d+)/);
  if(shortfall) return `Add $${(Number(shortfall[1])/100).toFixed(2)} to continue this rental.`;
  return /Add \$[\d.]+ to continue this rental|Story spending limit reached|Rental expired|Rental quote expired/.test(message) ? message : null;
}

export async function nextStoryStep(db: SupabaseClient, ownerId: string, projectId: string): Promise<StoryStep> {
  const { data: run, error: runError } = await db.from(RUNS).select(RUN_FIELDS)
    .eq("project_id", projectId).eq("owner_id", ownerId).eq("status", "running").maybeSingle();
  if (runError) throw runError;
  if (!run) return { action: "idle", run: null };
  const finish = async (status: "stopped" | "failed" | "completed", extra: Record<string, unknown> = {}) => {
    const { data, error } = await db.from(RUNS).update({
      status, active_clip_id: null, updated_at: new Date().toISOString(), completed_at: new Date().toISOString(), ...extra,
    }).eq("id", run.id).eq("status", "running").select(RUN_FIELDS).maybeSingle();
    if (error) throw error;
    return { action: status, run: data ?? run } as StoryStep;
  };

  const job = await activeJob(db, projectId);
  if (job) return { action: "waiting", run, activeJobId: String(job.id), clipId: String(job.clip_id) };
  if (run.stop_requested) return finish("stopped");

  if (run.active_clip_id) {
    const { data: activeClip, error } = await db.from(CLIPS).select("id,status").eq("id", run.active_clip_id).maybeSingle();
    if (error) throw error;
    if (!activeClip) return finish("failed", { error_message: "The active story clip no longer exists." });
    if (activeClip.status !== "validated") {
      const { data: latestJob, error: latestJobError } = await db.from(JOBS)
        .select("status,error_message,created_at").eq("project_id", projectId)
        .eq("clip_id", activeClip.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (latestJobError) throw latestJobError;
      // Only a job submitted after this run selected the clip can end the run;
      // failures from an earlier attempt at the same clip must not.
      const belongsToRun = Boolean(latestJob?.created_at && run.updated_at &&
        new Date(latestJob.created_at).getTime() >= new Date(run.updated_at).getTime());
      const pause = latestJob?.error_message && rentalPauseMessage(latestJob.error_message);
      if(belongsToRun && pause && ["failed","cancelled"].includes(latestJob.status)){
        const paused=await db.from(RUNS).update({status:"paused_funds",error_message:pause,updated_at:new Date().toISOString()})
          .eq("id",run.id).eq("status","running").select(RUN_FIELDS).maybeSingle();
        if(paused.error)throw paused.error;
        return {action:"paused_funds",run:paused.data??run};
      }
      if (belongsToRun && (latestJob?.status === "failed" || latestJob?.status === "cancelled"))
        return finish("failed", { error_message: latestJob.error_message || "The current clip could not be generated." });
      return { action: "render", run, clipId: String(activeClip.id) };
    }
  }

  const { data: clips, error: clipsError } = await db.from(CLIPS)
    .select("id,position,status,video_url").eq("project_id", projectId)
    .gte("position", run.next_position).order("position");
  if (clipsError) throw clipsError;
  // A run fills the unfinished sequence; approved videos are only redone when
  // the customer explicitly selected them.
  const selected = new Set((run.selected_clip_ids ?? []) as string[]);
  const next = clips?.find((clip) => selected.has(clip.id) && (clip.status !== "validated" || !clip.video_url));
  if (!next) return finish("completed");
  const { data, error } = await db.from(RUNS)
    .update({ active_clip_id: next.id, next_position: next.position + 1, updated_at: new Date().toISOString() })
    .eq("id", run.id).eq("status", "running").select(RUN_FIELDS).single();
  if (error) throw error;
  return { action: "render", run: data, clipId: String(next.id) };
}

// The owner's reference library, as the Studio loads it.
export async function referenceLibrary(db: SupabaseClient, ownerId: string): Promise<ReferenceImage[]> {
  const { data, error } = await db.from(REFERENCE_TABLE)
    .select("id,name,slug,description,storage_path,voice_storage_path,platform_voice_id,user_voice_id,category")
    .eq("owner_id", ownerId).is("archived_at", null);
  if (error) throw error;
  return await Promise.all((data ?? []).map(async (row) => ({
    id: row.id,
    name: row.name,
          slug: row.slug,
    description: row.description,
    category: row.category === "Location" || row.category === "Object" ? row.category : "Character",
    ...(isR2Media(row.storage_path) ? { storagePath: row.storage_path } : {}),
    url: isR2Media(row.storage_path) ? await publicMediaUrl(row.storage_path) : db.storage.from(REFERENCE_BUCKET).getPublicUrl(row.storage_path).data.publicUrl,
    ...(row.voice_storage_path
      ? { voiceStoragePath: row.voice_storage_path }
      : row.platform_voice_id ? { voiceStoragePath: `platform/${row.platform_voice_id}/voice.wav`, platformVoiceId: row.platform_voice_id } : row.user_voice_id ? { voiceStoragePath: `personal/${row.user_voice_id}/voice.wav`, userVoiceId: row.user_voice_id } : {}),
  })));
}

// Builds the clip's workflow exactly as the Studio does and submits it through
// the normal render route, signed as the owner. Returns the queued job id.
async function submitStoryClip(ownerId: string, projectId: string, clipId: string, rentalId: unknown) {
  const admin = adminClient();
  const [project] = await loadAccountProject(admin, ownerId, projectId);
  const target = project?.clips.find((clip) => clip.id === clipId);
  if (!project || !target) throw new Error("The next story clip is no longer available.");
  const payload = await assembleH3Workflow(project, target, await referenceLibrary(admin, ownerId));
  const origin = process.env.RENDER_CALLBACK_ORIGIN ?? "https://www.weavemotion.xyz";
  const response = await fetch(new URL("/api/renders", origin), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...internalRenderHeaders(ownerId) },
    body: JSON.stringify({ projectId, clipId, ...payload, rentalId: rentalId ?? undefined }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : "The next story clip could not be started.");
  return String(body.jobId);
}

// Advances the owner's running story, submitting the next clip if one is due.
// Safe to call repeatedly and from several places: a project has at most one
// active render, so a second caller sees "waiting" instead of submitting again.
export async function driveStoryRun(ownerId: string, projectId: string): Promise<StoryStep> {
  const admin = adminClient();
  const step = await nextStoryStep(admin, ownerId, projectId);
  if (step.action !== "render") return step;
  try {
    const jobId = await submitStoryClip(ownerId, projectId, step.clipId, step.run.gpu_rental_id);
    return { action: "waiting", run: step.run, activeJobId: jobId, clipId: step.clipId };
  } catch (error) {
    const message = error instanceof Error ? error.message : "The next story clip could not be started.";
    // Another caller may have submitted it first; that is not a failure.
    const job = await activeJob(admin, projectId);
    if (job) return { action: "waiting", run: step.run, activeJobId: String(job.id), clipId: String(job.clip_id) };
    if(rentalPauseMessage(message)) {
      const {data,error:pauseError}=await admin.from(RUNS).update({status:"paused_funds",error_message:message,updated_at:new Date().toISOString()})
        .eq("id",step.run.id as string).eq("status","running").select(RUN_FIELDS).maybeSingle();
      if(pauseError) throw pauseError;
      if (step.run.gpu_rental_id) await admin.from("comfyTR_gpu_rentals").update({release_requested:true}).eq("id",step.run.gpu_rental_id).eq("owner_id",ownerId);
      return {action:"paused_funds",run:data??step.run};
    }
    const { data } = await admin.from(RUNS).update({
      status: "failed", error_message: message, active_clip_id: null,
      updated_at: new Date().toISOString(), completed_at: new Date().toISOString(),
    }).eq("id", step.run.id as string).eq("status", "running").select(RUN_FIELDS).maybeSingle();
    return { action: "failed", run: data ?? step.run };
  }
}
