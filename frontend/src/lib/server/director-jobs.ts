import "server-only";
import OpenAI from "openai";
import { adminClient } from "./admin";
import { runDirector } from "./director";
import { directorInputSchema, type DirectorInput } from "../director-contract";
import { openAIUsage, recordUsage } from "./generation-usage";
import { publicMediaUrl } from "./video-storage";
import { CREDITS_EXHAUSTED_MESSAGE, isOpenAIFundingError } from "../credit-support.ts";
import { directorContinuityBlock } from "../director-continuity.ts";

export const DIRECTOR_JOB_TABLE = "comfyTR_director_jobs";
export function directorJobError(error: unknown): string {
  if (isOpenAIFundingError(error)) return CREDITS_EXHAUSTED_MESSAGE;
  if (error instanceof OpenAI.APIError) return error.status === 429
    ? "OpenAI quota or rate limit reached. Your saved brief is preserved; please retry later."
    : `OpenAI could not complete this prompt update (HTTP ${error.status ?? "unavailable"}). Your saved brief is preserved; please retry.`;
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string")
    return "name" in error && error.name === "ZodError"
      ? "The model returned an invalid prompt. Your saved brief is preserved; please retry."
      : error.message;
  return "Prompt update failed. Your saved brief is preserved; please retry.";
}

export async function enqueueDirectorJob(owner: string, input: DirectorInput, options: { batchId?: string } = {}) {
  if (!input.clipId) throw new Error("Choose a clip to update.");
  const client = adminClient();
  // While a bulk update runs, only that batch may start prompt jobs; otherwise a
  // manual update could take the project's single job slot between two clips.
  if (!options.batchId) {
    const active = await client.from("comfyTR_director_batches").select("id")
      .eq("project_id", input.project.id).eq("owner_id", owner).eq("status", "running").limit(1);
    if (active.error) throw active.error;
    if (active.data.length) throw new Error("A bulk prompt update is already running for this project.");
  }
  const predecessors = await client.from("comfyTR_clips")
    .select("id,title,continues_previous,technical_prompt,pending_description,requested_change,continuity_stale")
    .eq("project_id", input.project.id).eq("owner_id", owner).order("position");
  if (predecessors.error) throw predecessors.error;
  const blocked = directorContinuityBlock(predecessors.data.map(clip => ({
    id: clip.id, title: clip.title, continuesPrevious: clip.continues_previous,
    technicalPrompt: clip.technical_prompt, pendingDescription: clip.pending_description,
    requestedChange: clip.requested_change, continuityStale: clip.continuity_stale,
  })), input.clipId);
  if (blocked) throw new Error(blocked);
  // Refresh image URLs from owned storage at execution time, not from a browser URL that may expire.
  const refs = await client.from("comfyTR_reference_images").select("id,storage_path")
    .eq("owner_id", owner).in("id", input.references.map(r => r.id));
  if (refs.error) throw refs.error;
  if (refs.data.length !== input.references.length) throw new Error("Reference images must belong to your account.");
  const { data, error } = await client.rpc("comfyTR_enqueue_director_job", {
    owner_uuid: owner, project_uuid: input.project.id, clip_uuid: input.clipId,
    job_input: { ...input, referenceStorage: refs.data },
  });
  if (error) throw error;
  const job = Array.isArray(data) ? data[0] : data;
  if (!job?.id) throw new Error("The prompt update could not be queued. Please retry.");
  return job;
}

export async function processDirectorJob(id: string) {
  const client = adminClient();
  const configured = Number(process.env.DIRECTOR_MAX_CONCURRENT_JOBS ?? 3);
  const claim = await client.rpc("comfyTR_claim_director_job", {
    job_uuid: id, max_parallel: Number.isFinite(configured) ? Math.max(1, Math.min(10, Math.floor(configured))) : 3,
  });
  if (claim.error) throw claim.error;
  const job = claim.data?.[0];
  if (!job) return; // Another server owns the lease, or the job is already finished.
  const usage = { id: crypto.randomUUID(), owner_id: job.owner_id, project_id: job.project_id, provider: "openai", action: "revise" };
  try {
    const parsed = directorInputSchema.safeParse(job.input);
    if (!parsed.success) {
      // This is our saved data, not the model's answer. Paths only: no customer text.
      console.error("Director job input rejected", { jobId: id, issues: parsed.error.issues.map(issue => `${issue.path.join(".")}: ${issue.code}`) });
      throw new Error("Weavemotion could not prepare this project for a prompt update. Your scene is saved. If it happens again, contact support.");
    }
    const input = parsed.data;
    for (const reference of input.references) {
      const stored = job.input.referenceStorage.find((r: { id: string }) => r.id === reference.id);
      if (stored?.storage_path?.startsWith("r2:")) reference.url = await publicMediaUrl(stored.storage_path);
    }
    await recordUsage({ ...usage, status: "started" });
    // This signal belongs to the server job. It never follows the submitting browser's disconnect.
    const result = await runDirector(input, {
      distinctId: job.owner_id,
      sessionId: job.project_id,
      traceId: job.id,
    }, AbortSignal.timeout(240_000), async response => {
      Object.assign(usage, openAIUsage(response));
      await recordUsage({ ...usage, status: "started" });
    });
    const target = input.project.clips.find(c => c.id === job.clip_id)!;
    if (result.clips.length === 1) {
      result.clips = result.clips.map(c => ({ ...c,
        ...(!target.requestedChange?.trim() ? { title: target.title } : {}),
        // Keep the validated model mapping: Picture labels were compiled against this order.
        referenceIds: c.referenceIds,
      }));
      // An image may have finished while the Director was writing. Keep the
      // clip's current suggestions, not the copy from when the job was queued.
      const current = await client.from("comfyTR_clips").select("suggested_references").eq("id", job.clip_id).single();
      if (current.error) throw current.error;
      result.clips[0].suggestedReferences = current.data.suggested_references ?? [];
    }
    const finished = await client.rpc("comfyTR_finish_director_job", {
      job_uuid: id, token: job.lease_token, job_result: result,
    });
    if (finished.error) throw finished.error;
    await recordUsage({ ...usage, status: "completed", completed_at: new Date().toISOString() });
  } catch (error) {
    const failed = await client.rpc("comfyTR_finish_director_job", {
      job_uuid: id, token: job.lease_token, job_result: null, failure: directorJobError(error),
    });
    if (failed.error) throw failed.error; // Leave the expired lease recoverable if the database was unavailable.
    await recordUsage({ ...usage, status: "failed", completed_at: new Date().toISOString() });
  }
}

export async function recoverDirectorJobs() {
  const client = adminClient();
  // Prompt history lives with clips; terminal job receipts need only a short retention window.
  const pruned = await client.from(DIRECTOR_JOB_TABLE).delete().in("status", ["completed", "failed"])
    .lt("updated_at", new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString());
  if (pruned.error) throw pruned.error;
  const { data, error } = await client.from(DIRECTOR_JOB_TABLE).select("id")
    .or(`status.eq.queued,and(status.eq.running,lease_until.lt.${new Date().toISOString()})`)
    .order("created_at").limit(3);
  if (error) throw error;
  await Promise.all((data ?? []).map(job => processDirectorJob(job.id)));
}
