import { requestOrigin } from "@/lib/request-origin";
import { processorEnabled, processingSource, enqueueProcessing, refreshProcessing, processingPercent, PROCESSING_TABLE, type ProcessingRow } from "@/lib/server/video-processor";
import { z } from "zod";
import { authenticatedClient } from "@/lib/server/render-auth";
import { playbackProjectFields } from "@/lib/server/clip-playback";
import { mergeClipLabels, projectPlaybackPlan } from "@/lib/server/project-playback";
import { mergeFingerprint } from "@/lib/edited-merge-plan";
import { editVideoFile } from "@/lib/server/edit-video";
import { mergeVideoFiles } from "@/lib/server/merge-video";
import { adminClient } from "@/lib/server/admin";
import { exportFileName, purgeStaleExports } from "@/lib/server/video-cleanup";
import { downloadVideo, LEGACY_VIDEO_BUCKET, r2VideoPath, publicVideoUrl, signedVideoDownload, uploadVideo, videoSize } from "@/lib/server/video-storage";

export const runtime = "nodejs";
export const maxDuration = 300;
const requestSchema = z.object({ projectId: z.uuid() });

async function handle(request: Request, create: boolean) {
  try {
    if (create && request.headers.get("origin") !== requestOrigin(request))
      return Response.json({ error: "Invalid request origin." }, { status: 403 });
    const { client, user } = await authenticatedClient(request);
    const { projectId } = requestSchema.parse(create ? await request.json() : { projectId: new URL(request.url).searchParams.get("projectId") });
    const { data: project, error } = await client.from("comfyTR_projects")
      .select(`title,default_narrator_voice,merge_clip_numbers,${playbackProjectFields}`).eq("id", projectId).eq("owner_id", user.id).single();
    if (error || !project) return Response.json({ error: "Project not found." }, { status: 404 });
    const { plan, clipNumbers, preparations, narrationPending } = await projectPlaybackPlan(client, user.id, projectId, project);
    const labels = mergeClipLabels(project, clipNumbers);
    if (project.project_kind === "narration" && project.default_narrator_voice?.engine === "elevenlabs" && narrationPending)
      return Response.json({ error: "Narration is still being applied to a saved clip. Try merging again shortly." }, { status: 409 });
    const sources = plan.map(item => item.source);
    if (sources.some((path) => !path.startsWith("r2:videos/")))
      throw new Error("A project video has an invalid storage path.");
    const folder = `${user.id}/${projectId}/exports`;
    const name = exportFileName(mergeFingerprint(plan, labels));
    const exportPath = r2VideoPath(`${folder}/${name}`);
    const exists = await videoSize(exportPath).then(() => true).catch(() => false);
    if (!exists) {
      if (create) {
        // Bound work per request for long stories. The client can continue from
        // content-addressed variants already prepared by this batch.
        let prepared = 0;
        for (const playback of preparations) {
          if (await playback.isPrepared?.()) continue;
          if (prepared === 2) return Response.json({ preparingPlayback: true }, {
            status: 202, headers: { "Cache-Control": "private, no-store" },
          });
          await playback.prepare?.();
          prepared++;
        }
      }
      if (processorEnabled()) {
        const db = adminClient();
        const {data:existing,error:jobError} = await db.from(PROCESSING_TABLE).select("*").eq("owner_id",user.id)
          .eq("project_id",projectId).eq("kind","merge").eq("context->>storage_path",exportPath)
          .order("created_at",{ascending:false}).limit(1).maybeSingle();
        if (jobError) throw jobError;
        let job = existing ? await refreshProcessing(existing as ProcessingRow) : null;
        if (!job && create) {
          const refs = [];
          for (const item of plan) refs.push(await processingSource(item.editedSource??item.source,user.id,projectId));
          job = await enqueueProcessing(user.id,projectId,null,"merge",{operation:"merge",sources:refs,merge_mode:"copy",
            source_cuts:plan.map(item=>item.editedSource?[]:item.removed),...(labels?{clip_numbers:labels}:{})}, {storage_path:exportPath,fingerprint:name});
        }
        if (job?.status === "completed") {
          const filename = `${project.title.replace(/[^a-z0-9-]/gi,"-").slice(0,100)}.mp4`;
          return Response.json({videoUrl:await publicVideoUrl(client,exportPath),downloadUrl:await signedVideoDownload(exportPath,filename),filename},
            {headers:{"Cache-Control":"private, no-store"}});
        }
        if (job && ["failed","cancelled","stale"].includes(job.status))
          return Response.json({error:job.error??"This merge was cancelled or its source changed. Save the clips and try again."},{status:409});
        return Response.json({videoUrl:null,...(job?{processing:{id:job.id,status:job.status,percent:processingPercent(job.progress)}}:{})},
          {status:job?202:200,headers:{"Cache-Control":"private, no-store"}});
      }
      if (!create) {
        const legacy = client.storage.from(LEGACY_VIDEO_BUCKET);
        const { data: files } = await legacy.list(folder, { search: name });
        if (!files?.some((file) => file.name === name))
          return Response.json({ videoUrl: null }, { headers: { "Cache-Control": "no-store" } });
        const oldPath = `${folder}/${name}`;
        const filename = `${project.title.replace(/[^a-z0-9-]/gi, "-").slice(0, 100)}.mp4`;
        return Response.json({ videoUrl: await publicVideoUrl(client, oldPath), downloadUrl: await publicVideoUrl(client, oldPath, filename), filename }, { headers: { "Cache-Control": "no-store" } });
      }
      const bytes: Uint8Array[] = [];
      let total = 0;
      for (const item of plan) {
        const data = await downloadVideo(client, item.editedSource ?? item.source);
        total += data.byteLength;
        if (total > 512 * 1024 * 1024) throw new Error("This project's videos exceed the 512 MB merge limit.");
        bytes.push(item.removed.length && !item.editedSource ? (await editVideoFile(data, item.removed)).bytes : data);
      }
      const merged = await mergeVideoFiles(bytes);
      await uploadVideo(exportPath, merged);
      try { await purgeStaleExports(adminClient(), user.id, projectId); }
      catch (cleanupError) { console.error("Export cleanup deferred", cleanupError); }
    }
    const filename = `${project.title.replace(/[^a-z0-9-]/gi, "-").slice(0, 100)}.mp4`;
    return Response.json({ videoUrl: await publicVideoUrl(client, exportPath), downloadUrl: await signedVideoDownload(exportPath, filename), filename }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const auth = error instanceof Error && error.message === "AUTH_REQUIRED";
    console.error("Project merge failed", error instanceof Error ? error.message : "Storage error");
    return Response.json({ error: auth ? "Sign in to merge this project." : error instanceof Error ? error.message : "The videos could not be merged. Try again." }, { status: auth ? 401 : 400 });
  }
}

export async function GET(request: Request) { return handle(request, false); }
export async function POST(request: Request) { return handle(request, true); }
