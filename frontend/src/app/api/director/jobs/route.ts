import { requestOrigin } from "@/lib/request-origin";
import { after } from "next/server";
import { authenticatedClient } from "@/lib/server/render-auth";
import { DIRECTOR_JOB_TABLE, processDirectorJob } from "@/lib/server/director-jobs";
import { adminClient } from "@/lib/server/admin";

import { PLANNING_JOB_TABLE, processPlanningJob } from "@/lib/server/planning-jobs";

export const runtime = "nodejs";
export const maxDuration = 300;
export async function GET(request: Request) {
  try {
    const { client, user } = await authenticatedClient(request);
    const projectId = new URL(request.url).searchParams.get("projectId");
    if (!projectId) return Response.json({ error: "Project required." }, { status: 400 });
    const { data: revision, error } = await client.from(DIRECTOR_JOB_TABLE)
      .select("id,project_id,clip_id,status,error,updated_at,created_at")
      .eq("owner_id", user.id).eq("project_id", projectId).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (error) throw error;
    const planning = await client.from(PLANNING_JOB_TABLE).select("id,project_id,status,error,updated_at,created_at")
      .eq("owner_id", user.id).eq("project_id", projectId).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (planning.error) throw planning.error;
    if (planning.data && (!revision || planning.data.created_at > revision.created_at)) {
      const job = planning.data;
      if (["queued", "running"].includes(job.status)) after(() => processPlanningJob(job.id).catch(() => console.error("Narration recovery deferred", job.id)));
      return Response.json({ job: { ...job, clip_id: null, action: "plan" } }, { headers: { "Cache-Control": "no-store" } });
    }
    const data = revision;
    // Useful for local restarts too. Atomic leases prevent duplicate execution.
    if (data && (data.status === "queued" || data.status === "running"))
      after(() => processDirectorJob(data.id).catch(() => console.error("Director recovery deferred", data.id)));
    let result;
    if (data?.status === "needs_review") {
      const review = await client.from(DIRECTOR_JOB_TABLE).select("result").eq("id", data.id).eq("owner_id", user.id).single();
      if (review.error) throw review.error;
      result = review.data.result;
    }
    return Response.json({ job: data ? { ...data, ...(result ? { result } : {}) } : null }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Unable to check prompt update. Please retry." }, { status: 401 });
  }
}

export async function PATCH(request: Request) {
  if (request.headers.get("origin") !== requestOrigin(request))
    return Response.json({ error: "Same-origin requests required." }, { status: 403 });
  try {
    const { user } = await authenticatedClient(request);
    const body = await request.json();
    if (typeof body.id !== "string" || !["applied", "dismissed"].includes(body.action))
      return Response.json({ error: "Invalid review action." }, { status: 400 });
    const client = adminClient();
    const job = await client.from(DIRECTOR_JOB_TABLE).select("id,clip_id,base_revision")
      .eq("id", body.id).eq("owner_id", user.id).eq("status", "needs_review").maybeSingle();
    if (job.error || !job.data) return Response.json({ error: "Review not found." }, { status: 404 });
    if (body.action === "applied") {
      const clip = await client.from("comfyTR_clips").select("revision").eq("id", job.data.clip_id).single();
      if (clip.error || clip.data.revision <= job.data.base_revision)
        return Response.json({ error: "Save the proposed clips before completing the review." }, { status: 409 });
    }
    const updated = await client.from(DIRECTOR_JOB_TABLE).update({
      status: body.action === "applied" ? "completed" : "failed",
      error: body.action === "applied" ? null : "Sequence proposal dismissed. Your saved brief is preserved.",
      updated_at: new Date().toISOString(),
    }).eq("id", job.data.id).eq("owner_id", user.id).eq("status", "needs_review");
    if (updated.error) throw updated.error;
    return Response.json({ status: "reviewed" });
  } catch { return Response.json({ error: "Could not save the review decision." }, { status: 400 }); }
}
