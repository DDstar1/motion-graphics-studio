import { toolLog, type ToolJobCallback } from "@/lib/server/tool-job-dispatch";
import { applyToolJobUpdate, verifyToolCallback } from "@/lib/server/tool-job-updates";
import { z } from "zod";

export const runtime = "nodejs";
export const maxDuration = 30;

const callbackSchema = z.object({
  job_id: z.string(),
  status: z.enum(["downloading", "processing", "uploading", "completed", "failed"]),
  progress: z.number().optional(),
  stage: z.string().optional(),
  error: z.string().optional(),
  transcript: z.string().optional(),
  description: z.string().optional(),
  result_width: z.number().int().positive().optional(),
  result_height: z.number().int().positive().optional(),
  result_duration: z.number().positive().optional(),
  source_duration: z.number().positive().optional(),
});

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: jobId } = await params;
    if (!verifyToolCallback(request, jobId)) {
      toolLog("callback_unauthorized", {
        jobId, hasAuth: !!request.headers.get("authorization"),
        hasToken: new URL(request.url).searchParams.has("token"),
      }, "error");
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const parsed = callbackSchema.safeParse(body);
    if (!parsed.success) {
      toolLog("callback_invalid_payload", { jobId, issues: parsed.error.issues, keys: Object.keys(body ?? {}) }, "error");
      return Response.json({ error: "Invalid callback payload." }, { status: 400 });
    }
    const cb = parsed.data as ToolJobCallback;
    toolLog("callback_payload", {
      jobId, status: cb.status, progress: cb.progress, stage: cb.stage, error: cb.error,
      transcriptChars: cb.transcript?.length, descriptionChars: cb.description?.length,
      result: cb.result_width ? `${cb.result_width}x${cb.result_height} ${cb.result_duration}s` : undefined,
    });

    const result = await applyToolJobUpdate(jobId, cb, "callback");
    if (!result.ok) return Response.json({ error: "Job not found." }, { status: 404 });
    return Response.json({ ok: true, ...("ignored" in result ? { ignored: true } : {}) });
  } catch (error) {
    console.error("[tool-dispatch] callback_error", error);
    return Response.json({ error: "Callback processing failed." }, { status: 500 });
  }
}
