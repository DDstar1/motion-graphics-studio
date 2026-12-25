import { logRouteCall } from "@/lib/server/debug-log";
import { callbackErrorResponse } from "@/lib/server/callback-errors";
import { z } from "zod";
import { createClient } from "@supabase/supabase-js";
import { verifyRenderDeliveryToken, matchesRenderAttempt } from "@/lib/server/render-delivery";
import { recordUsage } from "@/lib/server/generation-usage";
import { after } from "next/server";
import { driveStoryRun } from "@/lib/server/story-runner";

export const runtime = "nodejs";

const inputSchema = z.object({
  jobId: z.uuid(), path: z.string().min(1).max(1024),
  attempt_id: z.uuid().optional(),
  expiresAt: z.number().int(), token: z.string().regex(/^[a-f0-9]{64}$/),
  error: z.string().min(1).max(1000),
}).strict();

async function handlePost(request: Request) {
  try {
    const input = inputSchema.parse(await request.json());
    if (!verifyRenderDeliveryToken(input.jobId, input.path, input.expiresAt, input.token, input.attempt_id))
      return Response.json({ error: "Invalid completion token." }, { status: 401 });
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_KEY;
    if (!url || !key) throw new Error("Render delivery is not configured.");
    const admin = createClient(url, key, { auth: { persistSession: false } });
    const { data: job, error } = await admin.from("comfyTR_render_jobs")
      .select("id,status,runpod_job_id,owner_id,project_id,created_at,attempt_id").eq("id", input.jobId).maybeSingle();
    if (error || !job) return Response.json({ error: "Render job not found." }, { status: 404 });
    if (!matchesRenderAttempt(job, input.attempt_id))
      return Response.json({ error: "Stale render attempt." }, { status: 409 });
    if (!String(job.runpod_job_id ?? "").startsWith("vast:"))
      return Response.json({ error: "This is not a Vast render." }, { status: 409 });
    if (["completed", "failed", "cancelled"].includes(job.status))
      return Response.json({ status: job.status });
    const { error: updateError } = await admin.rpc("comfyTR_fail_vast_attempt", {
      job_uuid: input.jobId, expected_attempt: input.attempt_id ?? null, failure_message: input.error,
    });
    if (updateError) throw updateError;
    await recordUsage({ id: job.id, external_id: job.id, owner_id: job.owner_id,
      project_id: job.project_id, provider: "vast", action: "render", status: "failed",
      created_at: job.created_at, completed_at: new Date().toISOString(),
      estimated_cost_cents: null, rate_snapshot: { excludes_idle_and_storage: true },
    });
    // A failed story clip ends its run; driveStoryRun records that.
    after(() => driveStoryRun(job.owner_id, job.project_id).catch((error) => console.error("Story advance failed", error)));
    return Response.json({ status: "failed" });
  } catch (error) {
    return callbackErrorResponse("render fail", error, "Could not record render failure.");
  }
}

export async function POST(request: Request) {
  return logRouteCall("render-callback", "fail", request, handlePost,
    (b) => ({ jobId: b.jobId, attemptId: b.attempt_id ?? null, workerError: typeof b.error === "string" ? b.error.slice(0, 1000) : null }));
}
