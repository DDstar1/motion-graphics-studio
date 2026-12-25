import { z } from "zod";
import { ACTIVE_DIALOGUE_STATUSES, type RefiningClip } from "@/lib/dialogue-status";
import { adminClient } from "@/lib/server/admin";
import { authenticatedClient } from "@/lib/server/render-auth";

type ActiveDialogueJob = {
  clip_id: string;
  source_path: string;
  comfyTR_clips: { video_url: string | null };
};

export async function GET(request: Request) {
  try {
    const { user } = await authenticatedClient(request);
    const projectId = z.uuid().safeParse(new URL(request.url).searchParams.get("projectId"));
    if (!projectId.success) return Response.json({ error: "Invalid project." }, { status: 400 });
    const { data, error } = await adminClient().from("comfyTR_dialogue_jobs")
      .select("clip_id,source_path,comfyTR_clips!inner(video_url)")
      .eq("comfyTR_clips.project_id", projectId.data).eq("comfyTR_clips.owner_id", user.id)
      .in("status", ACTIVE_DIALOGUE_STATUSES).returns<ActiveDialogueJob[]>();
    if (error) throw error;
    const clips: RefiningClip[] = (data ?? [])
      .filter(job => job.source_path === job.comfyTR_clips.video_url)
      .map(job => ({ clipId: job.clip_id, sourcePath: job.source_path }));
    return Response.json({ clips }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof Error && error.message === "AUTH_REQUIRED")
      return Response.json({ error: "Sign in to check dialogue progress." }, { status: 401 });
    return Response.json({ error: "Dialogue progress is temporarily unavailable." }, { status: 503 });
  }
}
