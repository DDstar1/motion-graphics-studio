import { authenticatedClient } from "@/lib/server/render-auth";
import { clearStaleToolJobs } from "@/lib/server/tool-job-cleanup";
import { advanceToolJobById } from "@/lib/server/tool-job-advance";
import { toolLog, toolWorkerBootProgress } from "@/lib/server/tool-job-dispatch";

export const runtime = "nodejs";
export const maxDuration = 30;

const JOB_TABLE = "comfyTR_tool_jobs";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { client, user } = await authenticatedClient(request);

    const { data: job, error } = await client
      .from(JOB_TABLE)
      .select("id,kind,status,error_message,progress,stage,created_at,updated_at,completed_at")
      .eq("id", id)
      .eq("owner_id", user.id)
      .eq("kind", "video_enhance")
      .single();
    if (error || !job) {
      toolLog("enhance_status_not_found", { id, error: error?.message ?? null });
      return Response.json({ error: "Job not found." }, { status: 404 });
    }

    // A job left in 'submitting' (its submit request died) can never progress.
    if (job.status === "submitting" && (await clearStaleToolJobs({ jobId: id })).length) {
      const { data: fresh } = await client.from(JOB_TABLE).select("status,error_message").eq("id", id).single();
      if (fresh) Object.assign(job, fresh);
    }

    // Submit a job waiting for its worker once that worker is ready (the
    // tool-worker cron does the same when no page is polling).
    if (job.status === "queued" && await advanceToolJobById(id) === "failed") {
      const { data: fresh } = await client.from(JOB_TABLE).select("status,error_message").eq("id", id).single();
      if (fresh) Object.assign(job, fresh);
    }

    // Fetch boot progress from Vast worker logs during the queued phase
    if (job.status === "queued" && !job.stage) {
      const boot = await toolWorkerBootProgress("video_enhance").catch(() => null);
      toolLog("enhance_status_boot_progress", { id, boot });
      if (boot) {
        job.stage = boot.stage;
        if (boot.progress != null) job.progress = boot.progress;
        Object.assign(job, { boot: { model_index: boot.model_index, model_total: boot.model_total,
          image_layer: boot.image_layer, runtime_phase: boot.runtime_phase } });
      }
    }

    return Response.json({ job }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const auth = error instanceof Error && error.message === "AUTH_REQUIRED";
    if (!auth) console.error("[tool-dispatch] enhance_status_error", error);
    return Response.json(
      { error: auth ? "Sign in to view job status." : "Failed to fetch job." },
      { status: auth ? 401 : 500 },
    );
  }
}
