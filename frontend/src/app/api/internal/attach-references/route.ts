import "server-only";
import { authenticatedUser } from "@/lib/server/render-auth";
import { adminClient } from "@/lib/server/admin";
import { autoAttachSuggestedReferences } from "@/lib/server/reference-auto-generate";
import { scheduleAutoReferenceRevisions } from "@/lib/server/planning-jobs";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(request: Request) {
  let owner: string;
  try {
    owner = (await authenticatedUser(request)).id;
  } catch {
    return Response.json({ error: "Sign in required." }, { status: 401 });
  }

  const { projectId } = await request.json().catch(() => ({}));
  if (!projectId) return Response.json({ error: "projectId required." }, { status: 400 });

  // Verify ownership
  const db = adminClient();
  const project = await db.from("comfyTR_projects").select("id").eq("id", projectId).eq("owner_id", owner).single();
  if (project.error) return Response.json({ error: "Project not found." }, { status: 404 });

  // Read suggestions stored on the clips
  const clips = await db.from("comfyTR_clips")
    .select("suggested_references, description")
    .eq("project_id", projectId)
    .eq("owner_id", owner);
  if (clips.error) return Response.json({ error: "Could not read clips." }, { status: 500 });

  const allSuggestions = (clips.data ?? []).flatMap(
    (c) => (c.suggested_references as Array<{ name: string; description: string; category?: string }> | null) ?? []
  );

  if (!allSuggestions.length) return Response.json({ message: "No suggestions found." });

  const descriptions = (clips.data ?? []).map((c) => (c.description as string | null) ?? "");
  try {
    const result = await autoAttachSuggestedReferences(owner, projectId, allSuggestions, descriptions);
    // Trigger Director to revise clips that had suggestions resolved.
    if (result.resolvedClipIds.length > 0) {
      await scheduleAutoReferenceRevisions(owner, projectId, result.resolvedClipIds).catch(err =>
        console.error("scheduleAutoReferenceRevisions failed after bulk attach:", err instanceof Error ? err.message : err)
      );
    }
    return Response.json({ message: "Reference image attempt finished.", count: allSuggestions.length, result });
  } catch (error) {
    console.error("automatic reference attachment failed", error);
    return Response.json({ error: "We couldn't prepare the suggested images. Try again, upload an image, or choose one from your library." }, { status: 503 });
  }
}
