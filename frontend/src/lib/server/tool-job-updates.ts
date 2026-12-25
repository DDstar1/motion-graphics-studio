import "server-only";
import { INCOMPLETE_UPLOAD } from "../describe-upload.ts";

import { createHmac, timingSafeEqual } from "node:crypto";
import { adminClient } from "./admin.ts";
import { toolLog } from "./tool-job-log.ts";
import type { ToolJobCallback } from "./tool-job-dispatch.ts";

const JOB_TABLE = "comfyTR_tool_jobs";
const ENHANCE_TABLE = "comfyTR_video_enhance_videos";
const DESCRIBE_TABLE = "comfyTR_describe_videos";
const TERMINAL = new Set(["completed", "failed", "cancelled"]);

/**
 * Worker errors can carry several KB of tool output (banners, tracebacks).
 * Users see one short line; the full text stays in the debug log.
 */
export function userFacingWorkerError(error: string | null | undefined) {
  const text = (error ?? "").trim();
  if (!text) return "The GPU worker reported a failure. Please retry.";
  if (/404 Not Found/i.test(text) && /\/describe\/[^/]+\/[^/?]+\.mp4/i.test(text)) return INCOMPLETE_UPLOAD;
  if (/no kernel image is available/i.test(text)) return "This GPU is incompatible with the worker. Retry with the same upload.";
  if (/out of ?memory|OutOfMemoryError/i.test(text)) return "The GPU ran out of memory on this video. Please retry.";
  if (/Failed to download|download error/i.test(text)) return "The GPU worker could not download its model. Please retry.";
  const firstLine = text.replace(/^Worker error:\s*/i, "").split(/\r?\n/)[0].trim();
  if (text.length <= 200 && !/\r?\n/.test(text)) return firstLine;
  return firstLine.length <= 160 ? `${firstLine} Please retry.` : "Processing failed on the GPU worker. Please retry.";
}

// ---------------------------------------------------------------------------
// Callback authentication. The worker cannot hold our secret (its Vast
// template env is managed separately), so each callback URL carries a
// per-job HMAC token instead.
// ---------------------------------------------------------------------------

function callbackSecret() {
  return process.env.TOOL_JOB_CALLBACK_SECRET?.trim() || "";
}

function callbackToken(jobId: string) {
  return createHmac("sha256", callbackSecret()).update(`tool-job:${jobId}`).digest("hex");
}

export function toolCallbackUrl(jobId: string) {
  const origin = process.env.RENDER_CALLBACK_ORIGIN ?? "https://www.weavemotion.xyz";
  const url = new URL(`/api/tool-jobs/${jobId}/callback`, origin);
  if (callbackSecret()) url.searchParams.set("token", callbackToken(jobId));
  return url.toString();
}

export function verifyToolCallback(request: Request, jobId: string): boolean {
  const secret = callbackSecret();
  if (!secret) return true;
  const auth = request.headers.get("authorization");
  const bearer = auth ? (auth.startsWith("Bearer ") ? auth.slice(7) : auth) : "";
  if (bearer && bearer === secret) return true;
  const token = new URL(request.url).searchParams.get("token") ?? "";
  const expected = callbackToken(jobId);
  return token.length === expected.length && timingSafeEqual(Buffer.from(token), Buffer.from(expected));
}

// ---------------------------------------------------------------------------
// Apply a worker status update. Used by the callback route and by the
// dispatcher when the worker's synchronous reply arrives (a backup in case a
// callback was lost). Settle/release RPCs are idempotent.
// ---------------------------------------------------------------------------

export async function applyToolJobUpdate(jobId: string, cb: ToolJobCallback, source: string) {
  const admin = adminClient();
  const { data: job, error: jobErr } = await admin
    .from(JOB_TABLE).select("id,kind,owner_id,status").eq("id", jobId).single();
  if (jobErr || !job) {
    toolLog("update_job_not_found", { jobId, source, error: jobErr?.message ?? null });
    return { ok: false as const, notFound: true };
  }
  if (TERMINAL.has(job.status)) {
    toolLog("update_ignored_terminal", { jobId, source, jobStatus: job.status, cbStatus: cb.status });
    return { ok: true as const, ignored: true };
  }

  if (cb.status === "completed") {
    if (job.kind === "video_enhance") {
      await admin.from(ENHANCE_TABLE).update({
        result_width: cb.result_width ?? null,
        result_height: cb.result_height ?? null,
        result_duration: cb.result_duration ?? null,
      }).eq("tool_job_id", jobId);
    } else if (job.kind === "describe") {
      await admin.from(DESCRIBE_TABLE).update({
        transcript: cb.transcript ?? null,
        description: cb.description ?? null,
      }).eq("tool_job_id", jobId);
    }
    const settle = await admin.rpc("comfyTR_settle_tool_job", {
      owner_uuid: job.owner_id, job_uuid: jobId, charge_amount: 25, execution_ms: 0,
    });
    toolLog("update_settled", { jobId, source, kind: job.kind, error: settle.error?.message ?? null });
  } else if (cb.status === "failed") {
    await admin.from(JOB_TABLE).update({
      status: "failed",
      error_message: userFacingWorkerError(cb.error),
      updated_at: new Date().toISOString(),
    }).eq("id", jobId);
    await admin.rpc("comfyTR_release_tool_job", { owner_uuid: job.owner_id, job_uuid: jobId });
    toolLog("update_failed", { jobId, source, error: cb.error ?? null });
  } else {
    await admin.from(JOB_TABLE).update({
      status: cb.status,
      // Workers report a 0–1 fraction; the loader shows a 0–100 percentage.
      ...(cb.progress != null ? { progress: cb.progress <= 1 ? Math.round(cb.progress * 100) : cb.progress } : {}),
      ...(cb.stage ? { stage: cb.stage } : {}),
      updated_at: new Date().toISOString(),
    }).eq("id", jobId);
  }
  return { ok: true as const };
}
