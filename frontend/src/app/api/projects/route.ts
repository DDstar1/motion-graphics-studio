import "server-only";
import { z } from "zod";
import { authenticatedClient } from "@/lib/server/render-auth";
import { adminClient } from "@/lib/server/admin";

export const runtime = "nodejs";

const deleteSchema = z.object({ projectId: z.uuid() }).strict();

export async function DELETE(request: Request) {
  try {
    const { user } = await authenticatedClient(request);
    const input = deleteSchema.parse(await request.json());
    const db = adminClient();
    const { data: project } = await db.from("comfyTR_projects")
      .select("id").eq("id", input.projectId).eq("owner_id", user.id).maybeSingle();
    if (!project) return Response.json({ error: "Project not found." }, { status: 404 });

    const pid = input.projectId;
    const uid = user.id;

    const clipIds = await db.from("comfyTR_clips").select("id").eq("project_id", pid).eq("owner_id", uid);
    const ids = (clipIds.data ?? []).map(r => r.id as string);
    if (ids.length) {
      await db.from("comfyTR_clip_prompt_versions").delete().in("clip_id", ids);
      await db.from("comfyTR_clip_video_edits").delete().in("clip_id", ids);
      await db.from("comfyTR_clip_video_assets").delete().in("clip_id", ids);
    }
    await db.from("comfyTR_clips").delete().eq("project_id", pid).eq("owner_id", uid);
    await db.from("comfyTR_project_references").delete().eq("project_id", pid).eq("owner_id", uid);
    await db.from("comfyTR_motion_graphics_versions").delete().eq("project_id", pid).eq("owner_id", uid);
    await db.from("comfyTR_motion_graphics_projects").delete().eq("project_id", pid).eq("owner_id", uid);
    await db.from("comfyTR_planning_jobs").delete().eq("project_id", pid).eq("owner_id", uid);
    await db.from("comfyTR_background_sounds").delete().eq("project_id", pid).eq("owner_id", uid);

    const { error } = await db.from("comfyTR_projects").delete().eq("id", pid).eq("owner_id", uid);
    if (error) throw error;

    return Response.json({ deleted: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not delete this project.";
    const status = message === "AUTH_REQUIRED" ? 401 : 500;
    return Response.json({ error: message }, { status });
  }
}
