import { debugLog, logRouteCall } from "@/lib/server/debug-log";
import { z } from "zod";
import { adminClient } from "@/lib/server/admin";
import { verifyRenderDeliveryToken, matchesRenderAttempt } from "@/lib/server/render-delivery";
import { RENDER_STAGES, type RenderProgress } from "@/lib/render-progress";

export const runtime = "nodejs";

const inputSchema = z.object({
  jobId: z.uuid(), path: z.string().min(1).max(1024),
  attempt_id: z.uuid().optional(),
  expiresAt: z.number().int(), token: z.string().regex(/^[a-f0-9]{64}$/),
  heartbeat: z.boolean().optional(),
  stage: z.enum(RENDER_STAGES),
  step: z.number().int().nonnegative().optional(), total: z.number().int().positive().optional(),
}).strict();

// Records worker progress with server timestamps. Updates never move a job
// backwards, so a delayed or retried post cannot rewind the progress bar.
async function handlePost(request: Request) {
  try {
    const input = inputSchema.parse(await request.json());
    if (!verifyRenderDeliveryToken(input.jobId, input.path, input.expiresAt, input.token, input.attempt_id))
      return Response.json({ error: "Invalid progress token." }, { status: 401 });
    const admin = adminClient();
    const { data: job, error } = await admin.from("comfyTR_render_jobs")
      .select("id,status,runpod_job_id,progress,updated_at,attempt_id").eq("id", input.jobId).maybeSingle();
    if (error || !job) return Response.json({ error: "Render job not found." }, { status: 404 });
    const priorStage = (job.progress as RenderProgress | null)?.stage ?? null;
    if (!input.heartbeat && priorStage !== input.stage)
      debugLog("render-callback", "stage_changed", { jobId: input.jobId, from: priorStage, to: input.stage, step: input.step ?? null, total: input.total ?? null });
    if (!matchesRenderAttempt(job, input.attempt_id))
      return Response.json({ error: "Stale render attempt." }, { status: 409 });
    if (!["submitting", "queued", "running"].includes(job.status))
      return Response.json({ status: job.status });

    if (String(job.runpod_job_id ?? "").startsWith("vast:")) {
      const { data, error: progressError } = await admin.rpc("comfyTR_record_vast_attempt_progress", {
        job_uuid: input.jobId, expected_attempt: input.attempt_id ?? null,
        stage_name: input.stage, step_number: input.step ?? null, step_total: input.total ?? null,
        is_heartbeat: input.heartbeat ?? false,
      });
      if (progressError) throw progressError;
      return Response.json(data);
    }
    if (input.heartbeat) {
      const { error: heartbeatError } = await admin.from("comfyTR_render_jobs")
        .update({ heartbeat_at: new Date().toISOString() }).eq("id", job.id).in("status", ["submitting", "queued", "running"]);
      if (heartbeatError) throw heartbeatError;
      return Response.json({ status: "heartbeat_recorded" });
    }

    const previous = (job.progress ?? null) as RenderProgress | null;
    const order = (stage: string) => RENDER_STAGES.indexOf(stage as RenderProgress["stage"]);
    if (previous && (order(input.stage) < order(previous.stage)
      || (input.stage === previous.stage && (input.stage !== "sampling" || (input.step ?? 0) <= (previous.step ?? 0)))))
      return Response.json({ status: "ignored" });

    const now = new Date().toISOString();
    const progress: RenderProgress = {
      stage: input.stage,
      ...(input.step !== undefined && input.total ? { step: input.step, total: input.total } : {}),
      updated_at: now,
      started_at: previous?.started_at ?? now,
      sampling_started_at: previous?.sampling_started_at
        ?? (input.stage === "sampling" ? now : undefined),
    };
    const update: Record<string, unknown> = { progress, updated_at: now };
    // RunPod status polling owns RunPod jobs' status; Vast reports only here.
    // A submitting job is left for the submit route to mark queued first.
    if (String(job.runpod_job_id ?? "").startsWith("vast:") && job.status === "queued") update.status = "running";
    const { data: updatedRows, error: updateError } = await admin.from("comfyTR_render_jobs").update(update)
      .eq("id", job.id).eq("updated_at", job.updated_at).in("status", ["submitting", "queued", "running"]).select("id");
    if (updateError) throw updateError;
    if (!updatedRows?.length) return Response.json({ status: "retry", error: "Render changed while recording progress." }, { status: 409 });
    return Response.json({ status: "recorded" });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not record progress." }, { status: 400 });
  }
}

export async function POST(request: Request) {
  return logRouteCall("render-callback", "progress", request, handlePost,
    (b) => ({ jobId: b.jobId, stage: b.stage, step: b.step ?? null, total: b.total ?? null, heartbeat: b.heartbeat ?? false }), { onlyFailures: true });
}
