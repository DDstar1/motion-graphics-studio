import "server-only";
import { authenticatedUser } from "@/lib/server/render-auth";
import { adminClient } from "@/lib/server/admin";
import { generateOneSuggestedReference } from "@/lib/server/reference-auto-generate";
import { scheduleAutoReferenceRevisions } from "@/lib/server/planning-jobs";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(request: Request) {
  let owner: string;
  try {
    owner = (await authenticatedUser(request)).id;
  } catch {
    return Response.json({ error: "Sign in required." }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const { projectId, suggestion } = body as {
    projectId?: string;
    suggestion?: { name: string; description: string; category?: string };
  };

  if (!projectId || !suggestion?.name || !suggestion?.description)
    return Response.json({ error: "projectId and suggestion required." }, { status: 400 });

  const db = adminClient();
  const project = await db.from("comfyTR_projects")
    .select("id")
    .eq("id", projectId).eq("owner_id", owner).single();
  if (project.error)
    return Response.json({ error: "Project not found." }, { status: 404 });

  const clips = await db.from("comfyTR_clips")
    .select("description")
    .eq("project_id", projectId).eq("owner_id", owner);
  const descriptions = (clips.data ?? []).map((c) => (c.description as string | null) ?? "");

  try {
    const { refId, affectedClipIds } = await generateOneSuggestedReference(owner, projectId, suggestion, descriptions);
    // Fire-and-forget: trigger Director to revise affected clips with <Picture N> tags.
    if (affectedClipIds.length > 0) {
      await scheduleAutoReferenceRevisions(owner, projectId, affectedClipIds).catch(err =>
        console.error("scheduleAutoReferenceRevisions failed after per-card generate:", err instanceof Error ? err.message : err)
      );
    }
    return Response.json({ refId });
  } catch (error) {
    console.error("reference generate failed:", suggestion.name, error instanceof Error ? error.message : error);
    const message = error instanceof Error ? error.message : "Could not generate the reference image.";
    return Response.json({ error: message }, { status: 503 });
  }
}
