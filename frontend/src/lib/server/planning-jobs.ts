import "server-only";
import { adminClient } from "./admin.ts";
import { directorInputSchema, type DirectorInput } from "../director-contract.ts";
import { prepareNarrationPlan } from "./narration-plan.ts";
import { runDirector, STORY_PLANNING_TIMEOUT_MS } from "./director.ts";
import { clipNarration } from "../narration.ts";
import { publicMediaUrl } from "./video-storage.ts";
import { CREDITS_EXHAUSTED_MESSAGE, isOpenAIFundingError } from "../credit-support.ts";
import { openAIUsage, recordUsage } from "./generation-usage.ts";

export const PLANNING_JOB_TABLE = "comfyTR_planning_jobs";
function planningErrorMessage(error: unknown) {
  if (error instanceof Error && error.message) return error.message;
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message;
  }
  return "Planning could not finish. Your prompt and narration are safe; please retry.";
}
export async function enqueuePlanningJob(owner: string, input: DirectorInput, approvedNarration?: string) {
  const db = adminClient();
  const [refs, project] = await Promise.all([
    db.from("comfyTR_reference_images").select("id,storage_path").eq("owner_id", owner).in("id", input.references.map(r => r.id)),
    db.from("comfyTR_projects").select("default_narrator_voice").eq("id", input.project.id).eq("owner_id", owner).single(),
  ]);
  if (refs.error) throw new Error(refs.error.message || "Could not load reference images.");
  if (project.error) throw new Error(project.error.message || "Project not found.");
  if (refs.data.length !== input.references.length) throw new Error("Reference images must belong to your account.");
  const queued = await db.rpc("comfyTR_enqueue_planning_job", { owner_uuid: owner, project_uuid: input.project.id,
    job_input: { ...input, approvedNarration, confirmedAudio: Boolean(approvedNarration), voiceSnapshot: project.data.default_narrator_voice, referenceStorage: refs.data } });
  if (queued.error) throw new Error(queued.error.message || "The clip plan could not be queued.");
  const job = Array.isArray(queued.data) ? queued.data[0] : queued.data;
  if (!job?.id) throw new Error("The clip plan could not be queued. Please try again.");
  return job;
}
export async function scheduleAutoReferenceRevisions(ownerId: string, projectId: string, resolvedClipIds: string[]) {
  if (!resolvedClipIds.length) return;
  const db = adminClient();
  const clips = await db.from("comfyTR_clips").select("id,suggested_references,continuity_stale,pending_description,requested_change")
    .eq("project_id", projectId).eq("owner_id", ownerId);
  if (clips.error) throw clips.error;
  // The last image completion starts one durable batch. Earlier completions
  // stay dirty instead of competing for the one active Director slot.
  if ((clips.data ?? []).some(clip => clip.suggested_references?.length)) return;
  if (!(clips.data ?? []).some(clip => clip.continuity_stale || clip.pending_description || clip.requested_change)) return;
  const { BATCH_TABLE, startDirectorBatch, driveDirectorBatch } = await import("./director-batches.ts");
  const active = await db.from(BATCH_TABLE).select("id").eq("project_id", projectId).eq("owner_id", ownerId).eq("status", "running").maybeSingle();
  if (active.error) throw active.error;
  if (active.data) return;
  let batch;
  try { batch = await startDirectorBatch(ownerId, projectId); }
  catch (error) {
    if (error instanceof Error && /already running/.test(error.message)) return;
    throw error;
  }
  const { after } = await import("next/server");
  after(() => driveDirectorBatch(batch.id).catch(() => console.error("Reference prompt batch deferred for recovery", batch.id)));
}

export async function processPlanningJob(id: string) {
  const db = adminClient();
  const claim = await db.rpc("comfyTR_claim_planning_job", { job_uuid: id });
  if (claim.error) throw claim.error;
  const job = claim.data?.[0];
  if (!job) return;
  const usage = { id: crypto.randomUUID(), owner_id: job.owner_id, project_id: job.project_id, provider: "openai", action: "plan" };
  let planningSignal: AbortSignal | undefined;
  try {
    const current = await db.rpc("comfyTR_planning_snapshot", { project_uuid: job.project_id });
    if (current.error) throw current.error;
    if (JSON.stringify(current.data) !== JSON.stringify(job.base_snapshot)) throw new Error("The project changed before planning. Your edits and saved narration are safe; please retry.");
    const input = directorInputSchema.parse(job.input);
    for (const ref of input.references) {
      const stored = job.input.referenceStorage.find((r: { id: string }) => r.id === ref.id);
      if (stored?.storage_path?.startsWith("r2:")) ref.url = await publicMediaUrl(stored.storage_path);
    }
    const observability = {
      distinctId: job.owner_id,
      sessionId: job.project_id,
      traceId: job.id,
    };
    // Trust the DB for project kind; a job with stale kind='narration' must not
    // run narration setup against a project that is no longer narration kind.
    if (input.project.kind === "narration") {
      const { data: kindRow } = await adminClient()
        .from("comfyTR_projects")
        .select("project_kind")
        .eq("id", input.project.id)
        .eq("owner_id", job.owner_id)
        .maybeSingle();
      if (kindRow?.project_kind !== "narration") {
        input.project.kind = (kindRow?.project_kind ?? "scene") as "scene" | "idea" | "narration";
      }
    }
    const isNarration = input.project.kind === "narration";
    const finishNarration = isNarration
      ? await prepareNarrationPlan(job.owner_id, input, job.input.confirmedAudio === true, job.input.approvedNarration, false, job.input.voiceSnapshot, observability)
      : undefined;
    if (!isNarration) {
      // Extend only this worker's current claim. Keep recovery from taking over
      // while the seven-minute Director request or its final writes are active.
      const now = Date.now();
      const extended = await db.from(PLANNING_JOB_TABLE)
        .update({ lease_until: new Date(now + STORY_PLANNING_TIMEOUT_MS + 60_000).toISOString() })
        .eq("id", id).eq("status", "running").eq("lease_token", job.lease_token)
        .gt("lease_until", new Date(now).toISOString()).select("id").maybeSingle();
      if (extended.error) throw extended.error;
      if (!extended.data) return;
    }
    await recordUsage({ ...usage, status: "started" });
    // The job's lifetime is independent of the browser request or connection.
    planningSignal = AbortSignal.timeout(isNarration ? 240_000 : STORY_PLANNING_TIMEOUT_MS);
    const result = await runDirector(input, observability, planningSignal, async response => {
      Object.assign(usage, openAIUsage(response)); await recordUsage({ ...usage, status: "started" });
    });
    if (isNarration && !finishNarration) throw new Error("Narration preparation did not finish.");
    const clips = isNarration && finishNarration
      ? finishNarration(result.clips).map(c => ({ ...c, narrationText: clipNarration(c),
          ...(c.narrationAudio ? { narratorVoice: { source: "generated", engine: "elevenlabs",
            name: job.input.voiceSnapshot?.name ?? "Narrator", elevenVoiceId: c.narrationAudio.voiceId, audio: c.narrationAudio } } : {}) }))
      : result.clips;
    const done = await db.rpc("comfyTR_finish_planning_job", { job_uuid: id, token: job.lease_token, job_result: { ...result, clips } });
    if (done.error) throw done.error;
    await recordUsage({ ...usage, status: "completed", completed_at: new Date().toISOString() });
    // Reference image generation is now user-triggered per suggestion card.
  } catch (error) {
    const failed = await db.rpc("comfyTR_finish_planning_job", { job_uuid: id, token: job.lease_token, job_result: null,
      failure: planningSignal?.aborted ? "Clip planning timed out. Your story is saved. Try planning a shorter section."
        : isOpenAIFundingError(error) ? CREDITS_EXHAUSTED_MESSAGE : planningErrorMessage(error) });
    if (failed.error) throw failed.error;
    await recordUsage({ ...usage, status: "failed", completed_at: new Date().toISOString() });
  }
}
export async function recoverPlanningJobs() {
  const db = adminClient();
  const jobs = await db.from(PLANNING_JOB_TABLE).select("id").or(`status.eq.queued,and(status.eq.running,lease_until.lt.${new Date().toISOString()})`).order("created_at").limit(3);
  if (jobs.error) throw jobs.error;
  await Promise.all((jobs.data ?? []).map(job => processPlanningJob(job.id)));
}
