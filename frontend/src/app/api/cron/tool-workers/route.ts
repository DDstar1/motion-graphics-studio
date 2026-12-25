import { after } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { sweepToolWorkers, toolLog } from "@/lib/server/tool-job-dispatch";
import { advanceAllWaitingToolJobs } from "@/lib/server/tool-job-advance";

export const runtime = "nodejs";
export const maxDuration = 120;

// Called by pg_cron (clipweave-tool-worker-sweep). Submits jobs whose worker
// became ready (renting a replacement only for a job still waiting, within
// its boot timeout) and destroys idle, stopped or never-ready tool workers.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret) {
    const given = Buffer.from(request.headers.get("authorization") ?? "");
    const expected = Buffer.from(`Bearer ${secret}`);
    if (given.length !== expected.length || !timingSafeEqual(given, expected))
      return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  after(async () => {
    try {
      // Jobs waiting for a worker are submitted here too, so they still run
      // when nobody keeps their page open.
      const advanced = await advanceAllWaitingToolJobs();
      if (Object.keys(advanced).length) toolLog("cron_advanced_waiting_jobs", { advanced });
    } catch (err) {
      toolLog("cron_advance_failed", { error: err instanceof Error ? err.message : String(err) }, "error");
    }
    try {
      const outcome = await sweepToolWorkers();
      if (Object.keys(outcome).some(action => action !== "keep")) toolLog("sweep", { outcome });
    } catch (err) {
      toolLog("sweep_failed", { error: err instanceof Error ? err.message : String(err) }, "error");
    }
  });
  return Response.json({ status: "sweep scheduled" });
}
