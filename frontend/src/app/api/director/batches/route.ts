import { after } from "next/server";
import { z } from "zod";
import { requestOrigin } from "@/lib/request-origin";
import { authenticatedClient } from "@/lib/server/render-auth";
import { adminClient } from "@/lib/server/admin";
import { BATCH_TABLE, batchErrorMessage, driveDirectorBatch, startDirectorBatch } from "@/lib/server/director-batches";

export const runtime = "nodejs";
export const maxDuration = 300;

const FIELDS = "id,project_id,status,total,done,current_clip_id,stop_requested,error,lease_until,created_at,updated_at,completed_at";
const noStore = { "Cache-Control": "no-store" };
const sameOrigin = (request: Request) => {
  const origin = request.headers.get("origin");
  return !!origin && origin === requestOrigin(request);
};

// Latest bulk prompt update for a project, so a reloaded page can follow it.
// Read with the server client, scoped to the signed-in owner: clients are not
// granted the lease columns, and the response never includes them.
export async function GET(request: Request) {
  try {
    const { user } = await authenticatedClient(request);
    const projectId = new URL(request.url).searchParams.get("projectId");
    if (!projectId || !z.uuid().safeParse(projectId).success)
      return Response.json({ error: "A valid project ID is required." }, { status: 400 });
    const { data, error } = await adminClient().from(BATCH_TABLE).select(FIELDS)
      .eq("owner_id", user.id).eq("project_id", projectId)
      .order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (error) throw error;
    if (!data) return Response.json({ batch: null }, { headers: noStore });
    const { lease_until: leaseUntil, ...batch } = data;
    // Useful after a restart too; the lease makes a second worker harmless.
    if (batch.status === "running" && (!leaseUntil || new Date(leaseUntil).getTime() < Date.now()))
      after(() => driveDirectorBatch(batch.id).catch(() => console.error("Director batch recovery deferred", batch.id)));
    return Response.json({ batch }, { headers: noStore });
  } catch {
    return Response.json({ error: "Unable to check the bulk prompt update. Please retry." }, { status: 401 });
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({ error: "Same-origin requests required." }, { status: 403 });
  let user;
  try { ({ user } = await authenticatedClient(request)); }
  catch { return Response.json({ error: "Sign in to update prompts." }, { status: 401 }); }
  const body = z.object({ projectId: z.uuid() }).safeParse(await request.json().catch(() => null));
  if (!body.success) return Response.json({ error: "A valid project ID is required." }, { status: 400 });
  try {
    const batch = await startDirectorBatch(user.id, body.data.projectId);
    after(() => driveDirectorBatch(batch.id).catch(() => console.error("Director batch deferred for recovery", batch.id)));
    const { data } = await adminClient().from(BATCH_TABLE).select(FIELDS).eq("id", batch.id).single();
    return Response.json({ batch: data ?? batch }, { status: 202, headers: noStore });
  } catch (error) {
    const message = batchErrorMessage(error);
    return Response.json({ error: message }, {
      status: message.includes("already running") ? 409 : message === "Project not found." || message === "Project not found" ? 404 : 400,
    });
  }
}

// Stops the run after the clip currently being updated.
export async function PATCH(request: Request) {
  if (!sameOrigin(request)) return Response.json({ error: "Same-origin requests required." }, { status: 403 });
  try {
    const { user } = await authenticatedClient(request);
    const body = z.object({ id: z.uuid(), action: z.literal("stop") }).safeParse(await request.json().catch(() => null));
    if (!body.success) return Response.json({ error: "Invalid request." }, { status: 400 });
    const { data, error } = await adminClient().from(BATCH_TABLE)
      .update({ stop_requested: true, updated_at: new Date().toISOString() })
      .eq("id", body.data.id).eq("owner_id", user.id).eq("status", "running").select("id");
    if (error) throw error;
    if (!data?.length) return Response.json({ error: "No bulk prompt update is running." }, { status: 404 });
    return Response.json({ status: "stopping" }, { headers: noStore });
  } catch {
    return Response.json({ error: "Could not stop the bulk prompt update." }, { status: 400 });
  }
}
