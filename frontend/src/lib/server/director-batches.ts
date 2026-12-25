import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient } from "./admin";
import { DIRECTOR_JOB_TABLE, enqueueDirectorJob, processDirectorJob } from "./director-jobs";
import { referenceLibrary } from "./story-runner";
import { loadAccountProject } from "@/lib/project-store";
import { clipsNeedingPrompt } from "@/lib/clip-prompt-state";
import { checkDirectorInput, directorInputSchema, type DirectorInput } from "@/lib/director-contract";
import { referenceMentionError } from "@/lib/reference-mentions";
import { referenceIdsFromDescription, updateClip, type Clip, type Project, type ReferenceImage } from "@/lib/studio-model";

// "Update all prompts", driven by the server so it keeps going after the page
// closes. It adds no Director behaviour: each step is the ordinary single-clip
// revision job (comfyTR_director_jobs), run one at a time in position order.
// The database allows one active Director job and one active batch per project.

export const BATCH_TABLE = "comfyTR_director_batches";
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
class LeaseLost extends Error {}

export function batchErrorMessage(error: unknown): string {
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") return error.message;
  return "The bulk prompt update could not be started.";
}

export async function startDirectorBatch(owner: string, projectId: string) {
  const admin = adminClient();
  const [project] = await loadAccountProject(admin, owner, projectId);
  if (!project) throw new Error("Project not found.");
  const pending = clipsNeedingPrompt(project.clips);
  if (!pending.length) throw new Error("All prompts are up to date.");
  const { data, error } = await admin.rpc("comfyTR_start_director_batch", {
    owner_uuid: owner, project_uuid: projectId, total_count: pending.length,
  });
  if (error) throw error;
  const batch = Array.isArray(data) ? data[0] : data;
  if (!batch?.id) throw new Error("The bulk prompt update could not be started.");
  return batch as { id: string };
}

// The same request the Studio sends for a single clip's "Update prompt".
function directorInputFor(project: Project, target: Clip, library: ReferenceImage[]): DirectorInput {
  const overrides = project.referenceMentionNames;
  const named = overrides ? library.map((ref) => (overrides[ref.id] ? { ...ref, slug: overrides[ref.id] } : ref)) : library;
  const brief = target.pendingDescription ?? target.description;
  const mentionError = referenceMentionError(brief, named, project.referenceIds);
  if (mentionError) throw new Error(mentionError);
  const referenceIds = referenceIdsFromDescription(brief, library, project.referenceIds);
  const snapshot = updateClip(project, target.id, { referenceIds });
  const input = directorInputSchema.parse({
    action: "revise",
    clipId: target.id,
    project: snapshot,
    references: library
      .filter((ref) => snapshot.referenceIds.includes(ref.id))
      .map(({ id, name, slug, description, url }) => ({ id, name, slug, description, url })),
  });
  delete input.project.narrationBeats;
  checkDirectorInput(input);
  return input;
}

type JobOutcome = { status: string; error: string | null };

// Runs one Director job to a terminal state. A job can stay queued when the
// global Director concurrency cap is full, so keep offering it until it is
// claimed. Each poll also renews the batch lease.
async function runJobToEnd(admin: SupabaseClient, jobId: string, beat: () => Promise<void>): Promise<JobOutcome> {
  const deadline = Date.now() + 14 * 60_000;
  for (;;) {
    await processDirectorJob(jobId).catch(() => console.error("Director batch job deferred", jobId));
    const { data, error } = await admin.from(DIRECTOR_JOB_TABLE).select("status,error").eq("id", jobId).single();
    if (error) throw error;
    if (data.status !== "queued" && data.status !== "running") return data as JobOutcome;
    if (Date.now() > deadline) throw new Error("The prompt update took too long.");
    await beat();
    await sleep(3000);
  }
}

export async function driveDirectorBatch(batchId: string) {
  const admin = adminClient();
  const claim = await admin.rpc("comfyTR_claim_director_batch", { batch_uuid: batchId });
  if (claim.error) throw claim.error;
  const batch = claim.data?.[0];
  if (!batch) return; // Another worker holds the lease, or the batch has ended.
  const token = batch.lease_token as string;
  const owner = batch.owner_id as string;
  const projectId = batch.project_id as string;
  let done = batch.done as number;
  let total = batch.total as number;
  let current: string | null = null;

  const finish = async (status: "completed" | "failed" | "stopped" | "needs_review", failure?: string) => {
    await admin.rpc("comfyTR_finish_director_batch", {
      batch_uuid: batchId, token, final_status: status, failure: failure ?? null,
    });
  };
  const step = async () => {
    const { data, error } = await admin.rpc("comfyTR_step_director_batch", {
      batch_uuid: batchId, token, done_count: done, total_count: total, clip_uuid: current,
    });
    if (error) throw error;
    const row = data?.[0];
    if (!row) throw new LeaseLost();
    return row as { stop_requested: boolean };
  };
  const beat = async () => { await step(); };

  try {
    const attempted = new Set<string>();
    for (;;) {
      // Resumed after a restart, or a job is still finishing: wait for it first.
      const active = await admin.from(DIRECTOR_JOB_TABLE).select("id")
        .eq("project_id", projectId).in("status", ["queued", "running"]).limit(1).maybeSingle();
      if (active.error) throw active.error;
      if (active.data) await runJobToEnd(admin, active.data.id, beat);

      const [project] = await loadAccountProject(admin, owner, projectId);
      if (!project) { await finish("failed", "The project no longer exists."); return; }
      const pending = clipsNeedingPrompt(project.clips);
      const next = pending[0];
      if (!next) { await finish("completed"); return; }
      const number = project.clips.findIndex((clip) => clip.id === next.id) + 1;
      if (attempted.has(next.id)) {
        await finish("failed", `Clip ${number} (${next.title}) still needs its prompt after an update. Open it to see why.`);
        return;
      }
      attempted.add(next.id);
      // Finishing a clip marks every later clip stale, so the remaining count can grow.
      total = Math.max(total, done + pending.length);
      current = next.id;
      if ((await step()).stop_requested) { await finish("stopped"); return; }

      let job;
      try {
        const input = directorInputFor(project, next, await referenceLibrary(admin, owner));
        for (let attempt = 0; ; attempt++) {
          try { job = await enqueueDirectorJob(owner, input, { batchId }); break; }
          catch (error) {
            // A stray job took the slot between two clips; give it a moment.
            if (attempt < 3 && /already running/.test(batchErrorMessage(error))) { await sleep(5000); continue; }
            throw error;
          }
        }
      } catch (error) {
        if (error instanceof LeaseLost) throw error;
        await finish("failed", `Stopped at Clip ${number} (${next.title}): ${batchErrorMessage(error)}`);
        return;
      }
      const outcome = await runJobToEnd(admin, job.id, beat);
      if (outcome.status === "completed") { done += 1; continue; }
      if (outcome.status === "needs_review") {
        await finish("needs_review", `Clip ${number} (${next.title}) proposes several clips. Review the sequence, then run Update all prompts again.`);
        return;
      }
      await finish("failed", `Stopped at Clip ${number} (${next.title}): ${outcome.error ?? "its prompt could not be updated."}`);
      return;
    }
  } catch (error) {
    if (error instanceof LeaseLost) return; // Another worker took over; it continues the run.
    await finish("failed", batchErrorMessage(error)).catch(() => {});
    console.error("Director batch failed", batchId);
  }
}

// Resumes batches whose worker stopped renewing its lease (for example after a
// deploy), and drops old finished batches.
let lastPrune = 0;
export async function recoverDirectorBatches() {
  const admin = adminClient();
  // Pruning is housekeeping, so do it at most every six hours per server
  // process; every cron minute would only add database requests and log lines.
  if (Date.now() - lastPrune > 6 * 60 * 60 * 1000) {
    lastPrune = Date.now();
    await admin.from(BATCH_TABLE).delete().neq("status", "running")
      .lt("updated_at", new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString());
  }
  const { data, error } = await admin.from(BATCH_TABLE).select("id").eq("status", "running")
    .or(`lease_until.is.null,lease_until.lt.${new Date().toISOString()}`).order("created_at").limit(5);
  if (error) throw error;
  await Promise.allSettled((data ?? []).map((batch) => driveDirectorBatch(batch.id)));
}
