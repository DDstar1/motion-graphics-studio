import { logRouteCall } from "@/lib/server/debug-log";
import { z } from "zod";
import { after } from "next/server";
import { renderActor } from "@/lib/server/internal-render";
import { dispatchUntilAssigned } from "@/lib/server/vast-dispatch";

export const runtime = "nodejs";
export const maxDuration = 300;

const inputSchema = z.object({ jobId: z.uuid() }).strict();

// Internal only: the server's signed call that continues handing a queued
// Vast job to a worker in a fresh invocation (see dispatchUntilAssigned).
async function handlePost(request: Request) {
  try {
    const { client, user, internal } = await renderActor(request);
    if (!internal) return Response.json({ error: "Not available." }, { status: 404 });
    const { jobId } = inputSchema.parse(await request.json());
    const { data: job } = await client.from("comfyTR_render_jobs")
      .select("id").eq("id", jobId).eq("owner_id", user.id).maybeSingle();
    if (!job) return Response.json({ error: "Render job not found." }, { status: 404 });
    after(() => dispatchUntilAssigned(jobId, user.id));
    return Response.json({ status: "dispatching" }, { status: 202 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Dispatch failed.";
    return Response.json({ error: message }, { status: message === "AUTH_REQUIRED" ? 401 : 400 });
  }
}

export async function POST(request: Request) {
  return logRouteCall("render", "dispatch_continue", request, handlePost,
    (b) => ({ jobId: b.jobId }), { onlyFailures: true });
}
