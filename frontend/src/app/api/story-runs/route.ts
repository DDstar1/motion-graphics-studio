import { requestOrigin } from "@/lib/request-origin";
import { z } from "zod";
import { authenticatedClient } from "@/lib/server/render-auth";
import { driveStoryRun } from "@/lib/server/story-runner";
import { storyClipBlockReason, storyReadyPrefix } from "@/lib/story-ready-prefix";

export const runtime = "nodejs";

const RUNS = "comfyTR_story_runs";
const CLIPS = "comfyTR_clips";
const JOBS = "comfyTR_render_jobs";
const inputSchema = z.object({
  projectId: z.uuid(),
  action: z.enum(["start", "advance", "stop","continue_free"]),
  rentalId: z.uuid().nullish(),
  spendLimitCents:z.number().int().positive().optional(),
  clipIds: z.array(z.uuid()).min(1).optional(),
});

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  return !!origin && origin === requestOrigin(request);
}

async function activeJob(client: Awaited<ReturnType<typeof authenticatedClient>>["client"], projectId: string) {
  const { data, error } = await client.from(JOBS)
    .select("id,clip_id,status")
    .eq("project_id", projectId)
    .in("status", ["submitting", "queued", "running"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function GET(request: Request) {
  try {
    const { client, user } = await authenticatedClient(request);
    const projectId = new URL(request.url).searchParams.get("projectId");
    if (!projectId || !z.uuid().safeParse(projectId).success)
      return Response.json({ error: "A valid project ID is required." }, { status: 400 });
    const { data, error } = await client.from(RUNS)
      .select("id,status,next_position,active_clip_id,stop_requested,error_message,selected_clip_ids,created_at,updated_at,completed_at")
      .eq("project_id", projectId)
      .eq("owner_id", user.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return Response.json({ run: data ?? null }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not read the story run." }, { status: 400 });
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request))
    return Response.json({ error: "Same-origin requests required." }, { status: 403 });
  try {
    const { client, user } = await authenticatedClient(request);
    const input = inputSchema.parse(await request.json());
    const { data: project, error: projectError } = await client.from("comfyTR_projects")
      .select("id,project_kind,default_narrator_voice").eq("id", input.projectId).eq("owner_id", user.id).maybeSingle();
    if (projectError) throw projectError;
    if (!project) return Response.json({ error: "Project not found." }, { status: 404 });
    if (project.project_kind === "motion_graphics")
      return Response.json({ error: "Motion Graphics projects do not use Story clip plans." }, { status: 409 });

    if (input.action === "start") {
      const { data: compiling, error: compilingError } = await client.from("comfyTR_director_jobs")
        .select("id").eq("project_id", input.projectId).in("status", ["queued", "running"]).limit(1);
      if (compilingError) throw compilingError;
      if (compiling?.length) return Response.json({ error: "Wait for the active prompt update to finish." }, { status: 409 });
      if (await activeJob(client, input.projectId))
        return Response.json({ error: "Wait for the active render to finish before starting the full story." }, { status: 409 });
      const { data: clips, error: clipsError } = await client.from(CLIPS)
        .select("id,title,description,narration_text,narrator_voice,technical_prompt,pending_description,requested_change,continuity_stale,suggested_references,reference_ids")
        .eq("project_id", input.projectId).order("position");
      if (clipsError) throw clipsError;
      if (!clips?.length) return Response.json({ error: "Add clips before generating the full story." }, { status: 409 });
      const { data: links, error: linksError } = await client.from("comfyTR_project_references")
        .select("reference_image_id").eq("project_id", input.projectId);
      if (linksError) throw linksError;
      const { data: references, error: referenceError } = await client.from("comfyTR_reference_images")
        .select("id,name,slug").eq("owner_id", user.id).is("archived_at", null).in("id", (links ?? []).map(link => link.reference_image_id));
      if (referenceError) throw referenceError;
      const mapped = clips.map(clip => ({ ...clip,
        description: clip.description, narrationText: clip.narration_text, narratorVoice: clip.narrator_voice, technicalPrompt: clip.technical_prompt, pendingDescription: clip.pending_description,
        requestedChange: clip.requested_change, continuityStale: clip.continuity_stale,
        suggestedReferences: clip.suggested_references,
        referenceIds: clip.reference_ids ?? [],
      }));
      const availableReferences = (references ?? []).map(reference => reference.id);
      const ready = storyReadyPrefix(mapped, availableReferences, references ?? [], project.project_kind, project.default_narrator_voice);
      const readyIds = new Set(ready.map(clip => clip.id));
      const selectedIds = [...new Set(input.clipIds ?? ready.map((clip) => clip.id))];
      if (selectedIds.some((id) => !clips.some((clip) => clip.id === id)))
        return Response.json({ error: "A selected clip is not part of this story." }, { status: 409 });
      if (!selectedIds.length || selectedIds.some(id => !readyIds.has(id))) {
        const blocked = mapped[ready.length];
        const reason = blocked ? storyClipBlockReason(blocked, availableReferences, references ?? [], project.project_kind, project.default_narrator_voice) : null;
        return Response.json({ error: blocked ? `Clip ${ready.length + 1} — ${blocked.title}: ${reason ?? "Resolve this clip before selecting later clips."}` : "Select at least one ready clip to generate." }, { status: 409 });
      }
      const { data: run, error } = await client.from(RUNS)
        .insert({ project_id: input.projectId, owner_id: user.id, selected_clip_ids: selectedIds, gpu_rental_id: input.rentalId ?? null, spend_limit_cents: input.rentalId ? input.spendLimitCents : null })
        .select("id,status,next_position,active_clip_id,stop_requested,error_message,selected_clip_ids,created_at,updated_at")
        .single();
      if (error) {
        if (error.code === "23505") {
          const { data: existing } = await client.from(RUNS).select("id,status,next_position,active_clip_id,stop_requested,error_message,selected_clip_ids,created_at,updated_at")
            .eq("project_id", input.projectId).eq("owner_id", user.id).eq("status", "running").maybeSingle();
          return Response.json({ run: existing, resumed: true }, { status: 202 });
        }
        throw error;
      }
      const step = await driveStoryRun(user.id, input.projectId);
      return Response.json({ ...step, run: step.run ?? run }, { status: 201 });
    }

    if(input.action==="continue_free") {
      const last=await client.from(RUNS).select("id,status").eq("owner_id",user.id).eq("project_id",input.projectId)
        .order("created_at",{ascending:false}).limit(1).maybeSingle();
      if(last.error)throw last.error;
      if(last.data?.status!=="paused_funds")return Response.json({error:"This story is no longer paused."},{status:409});
      const updated=await client.from(RUNS).update({status:"running",gpu_rental_id:null,error_message:null,updated_at:new Date().toISOString()})
        .eq("owner_id",user.id).eq("project_id",input.projectId).eq("id",last.data.id).eq("status","paused_funds").select("id").single();
      if(updated.error) throw updated.error;
      return Response.json(await driveStoryRun(user.id,input.projectId));
    }

    if (input.action === "stop") {
      const { data: run, error: runError } = await client.from(RUNS).select("id")
        .eq("project_id", input.projectId).eq("owner_id", user.id).eq("status", "running").maybeSingle();
      if (runError) throw runError;
      if (!run) return Response.json({ action: "idle", run: null });
      const job = await activeJob(client, input.projectId);
      const values = job
        ? { stop_requested: true, updated_at: new Date().toISOString() }
        : { status: "stopped", stop_requested: true, active_clip_id: null, updated_at: new Date().toISOString(), completed_at: new Date().toISOString() };
      const { data, error } = await client.from(RUNS).update(values).eq("id", run.id).select().single();
      if (error) throw error;
      return Response.json({ run: data, action: job ? "stopping" : "stopped" });
    }

    // The server submits the next clip itself (see story-runner), so the page
    // only follows the job it is given. A clip finishing also advances the run
    // without the page; this call is the page's way to catch up or resume.
    return Response.json(await driveStoryRun(user.id, input.projectId));
  } catch (error) {
    if (error instanceof Error && error.message === "AUTH_REQUIRED")
      return Response.json({ error: "Sign in to generate a full story." }, { status: 401 });
    return Response.json({ error: error instanceof Error ? error.message : "Could not update the story run." }, { status: 400 });
  }
}
