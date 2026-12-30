import "server-only";
import { interruptedMotionPipeline, motionPipelineState, withoutPipelineMarkers } from "@/lib/motion-pipeline-state";
import { abandonedMotionRender, MOTION_WORKER_FAILURE, MOTION_WORKER_RETRY } from "@/lib/motion-render-recovery";
import { previewImages } from "../references/storage";
import { z } from "zod";
import { apiError, authorizedProject } from "../shared";
import { adminClient } from "@/lib/server/admin";
import { destroyIdleMotionWorkers, pollWorker, submitMotionRender } from "@/lib/server/motion-graphics-worker";
import { generateRemotionFiles, summarizeMotionRenderError } from "@/lib/server/motion-graphics";
import { signedMediaUrl } from "@/lib/server/video-storage";
import { falBalance, falBalanceSufficient } from "@/lib/server/fal-audio";

export const runtime = "nodejs";
export const maxDuration = 240;

export async function GET(request: Request) {
  try {
    const projectId = z.uuid().parse(new URL(request.url).searchParams.get("projectId"));
    const { user, project, references, store } = await authorizedProject(request, projectId, true);
    const db = adminClient();
    const [state, versions] = await Promise.all([
      db.from("comfyTR_motion_graphics_projects").select("narration_text,voice_id,narration_manifest,creative_plan,current_revision,narration_sound_id,background_audio_enabled,render_cache,updated_at")
        .eq("project_id", projectId).eq("owner_id", user.id).maybeSingle(),
      db.from("comfyTR_motion_graphics_versions").select("id,revision,instruction,status,progress,repair_attempt,repair_started_at,error,output_path,source_path,source_files,source_sha256,worker_job_id,worker_url,created_at")
        .eq("project_id", projectId).eq("owner_id", user.id).order("revision", { ascending: false }).limit(20),
    ]);
    if (state.error) throw state.error;
    if (versions.error) throw versions.error;
    const rows = versions.data ?? [];
    async function expire(row: typeof rows[number], failure: string) {
      let update = db.from("comfyTR_motion_graphics_versions").update({ status: "failed", error: failure, progress: 0 })
        .eq("id", row.id).eq("owner_id", user.id).eq("status", row.status);
      update = row.worker_job_id ? update.eq("worker_job_id", row.worker_job_id) : update.is("worker_job_id", null);
      const changed = await update.select("id").maybeSingle();
      if (changed.error) throw changed.error;
      if (changed.data) { row.status = "failed"; row.error = failure; row.progress = 0; }
    }
    for (const row of rows) {
      const abandoned = abandonedMotionRender(row);
      if (abandoned) { await expire(row, abandoned); continue; }
      if (!row.worker_job_id || !["queued", "rendering"].includes(row.status)) continue;
      try {
        const job = await pollWorker(row.worker_job_id, row.worker_url);
        if (job.status === "completed") {
          const path = row.output_path;
          if (!path) throw new Error("The worker completed without a registered output path.");
          await db.from("comfyTR_motion_graphics_versions").update({ status: "completed", progress: 100,
            output_path: path, completed_at: new Date().toISOString(), error: null }).eq("id", row.id).eq("owner_id", user.id);
          row.status = "completed"; row.progress = 100; row.output_path = path;
        } else if (job.status === "failed") {
          const failure = String(job.error ?? "Renderer failed without a diagnostic.").slice(0, 12000);
          await db.from("comfyTR_motion_graphics_versions").update({ status: "failed", progress: 100, error: failure }).eq("id", row.id).eq("owner_id", user.id);
          row.status = "failed"; row.progress = 100; row.error = failure;
        } else {
          row.status = job.status === "queued" ? "queued" : "rendering";
          row.progress = Math.max(0, Math.min(99, Number(job.progress) || 5));
          await db.from("comfyTR_motion_graphics_versions").update({ status: row.status, progress: row.progress }).eq("id", row.id).eq("owner_id", user.id);
        }
      } catch {
        const abandoned = abandonedMotionRender(row, Date.now(), true);
        if (abandoned) await expire(row, abandoned);
      }
    }

    const noActiveRenders = rows.every(r => !["queued", "rendering"].includes(r.status));
    if (noActiveRenders) void destroyIdleMotionWorkers();

    // A worker failure is returned to the Claude director with the previous generated files.
    // Polling can initiate one eligible source repair; this is separate from the draft repair service.
    const latest = rows[0];
    const failed = latest?.status === "failed" && !latest.error?.startsWith(MOTION_WORKER_FAILURE) && latest.worker_job_id && latest.repair_attempt < 1
      && (!latest.repair_started_at || Date.now() - new Date(latest.repair_started_at).getTime() > 300_000) ? latest : undefined;
    if (failed) {
      const claimAt = new Date().toISOString();
      let claim = db.from("comfyTR_motion_graphics_versions").update({ repair_started_at: claimAt,
        repair_attempt: failed.repair_attempt + 1 }).eq("id", failed.id).eq("owner_id", user.id);
      claim = failed.repair_started_at ? claim.eq("repair_started_at", failed.repair_started_at) : claim.is("repair_started_at", null);
      const claimed = await claim.select("id").maybeSingle();
      if (claimed.data) {
        try {
          const session = state.data;
          if (!session) throw new Error("Motion project state is missing.");
          const source = failed.source_files as Array<{ path: string; content: string }>;
          const words = (session.narration_manifest as { words: Array<{ text: string; start: number; end: number }> }).words;
          const repairInstruction = `Automatic render repair. The worker reported this compiler/render error:\n${failed.error ?? "Unknown render error"}\nFix the generated project while preserving its intent, exact voiceover words, timestamps, assets, duration, and style.`;
          const { data: priorFailures, error: priorFailuresError } = await db.from("comfyTR_motion_graphics_versions")
            .select("revision,error").eq("project_id", projectId).eq("owner_id", user.id).eq("status", "failed")
            .not("error", "is", null).order("revision", { ascending: true });
          if (priorFailuresError) throw priorFailuresError;
          const previousRenderFailures = (priorFailures ?? []).map(row => ({
            revision: row.revision,
            summary: summarizeMotionRenderError(row.error),
          }));
          const files = await generateRemotionFiles({ prompt: project.story, narration: session.narration_text, duration: Number(session.narration_manifest.duration), words,
            plan: session.creative_plan, instruction: repairInstruction,
            previousFiles: source, previousRenderFailures, references }, { distinctId: user.id, sessionId: projectId, traceId: crypto.randomUUID() });
          const sound = session.narration_sound_id ? await db.from("comfyTR_background_sounds").select("storage_path").eq("id", session.narration_sound_id)
            .eq("owner_id", user.id).eq("status", "ready").single() : null;
          if (sound && (sound.error || !sound.data?.storage_path)) throw new Error("The prepared narration audio is unavailable.");
          const revision = Number(session.current_revision) + 1;
          await submitMotionRender({ owner: user.id, projectId, revision, repairAttempt: failed.repair_attempt + 1,
            files, narrationPath: sound?.data?.storage_path ?? null, references: references.slice(0, 8).map(ref => ({ id: ref.id, storagePath: ref.storagePath })),
            words, plan: session.creative_plan, instruction: "Automatic repair" });
        } catch (error) {
          await db.from("comfyTR_motion_graphics_versions").update({ error: `${failed.error ?? "Render failed"}\nRepair attempt failed: ${error instanceof Error ? error.message : "Unknown error"}`.slice(0, 12000) }).eq("id", failed.id);
        }
      }
    }

    const resultVersions = await db.from("comfyTR_motion_graphics_versions").select("id,revision,instruction,status,progress,repair_attempt,error,output_path,source_path,created_at,worker_job_id")
      .eq("project_id", projectId).eq("owner_id", user.id).order("revision", { ascending: false }).limit(20);
    if (resultVersions.error) throw resultVersions.error;
    const output = await Promise.all((resultVersions.data ?? []).map(async row => ({
      id: row.id, revision: row.revision, instruction: row.instruction, status: row.status,
      progress: row.progress, repairAttempt: row.repair_attempt,
      error: row.status === "failed" ? (row.error?.startsWith(MOTION_WORKER_FAILURE) ? MOTION_WORKER_RETRY
        : "This version could not render. Press 'Create another video' to try again.") : null,
      createdAt: row.created_at,
      videoUrl: row.status === "completed" && row.output_path ? await signedMediaUrl(row.output_path) : null,
    })));
    const { count: freeMotionUsed } = await db.from("comfyTR_free_motion_claims")
      .select("id", { count: "exact", head: true }).eq("owner_id", user.id);
    let renderCache = state.data?.render_cache as Record<string, unknown> | null;
    const pipeline = motionPipelineState(renderCache, resultVersions.data ?? []);
    let pipelineStep = pipeline.step;
    if (pipeline.clear && renderCache) {
      const interruption = interruptedMotionPipeline(renderCache, resultVersions.data ?? []);
      const retainedCache = { ...withoutPipelineMarkers(renderCache), ...(interruption ? {
        pipeline_error: interruption, pipeline_failed_step: renderCache.pipeline_step,
        pipeline_failed_at: new Date().toISOString(),
      } : {}) };
      let cleanup = db.from("comfyTR_motion_graphics_projects")
        .update({ render_cache: retainedCache, updated_at: new Date().toISOString() })
        .eq("project_id", projectId).eq("owner_id", user.id)
        .eq("render_cache->>pipeline_step", String(renderCache.pipeline_step));
      cleanup = typeof renderCache.pipeline_started_at === "string"
        ? cleanup.eq("render_cache->>pipeline_started_at", renderCache.pipeline_started_at)
        : cleanup.is("render_cache->>pipeline_started_at", null);
      if (state.data?.updated_at) cleanup = cleanup.eq("updated_at", state.data.updated_at);
      const cleared = await cleanup.select("project_id").maybeSingle();
      if (cleared.error) throw cleared.error;
      if (cleared.data) renderCache = retainedCache;
      if (!cleared.data) {
        // Another render changed the snapshot. Never overwrite or hide its fresh progress.
        const latest = await db.from("comfyTR_motion_graphics_projects").select("render_cache")
          .eq("project_id", projectId).eq("owner_id", user.id).maybeSingle();
        if (latest.error) throw latest.error;
        renderCache = latest.data?.render_cache as Record<string, unknown> | null;
        pipelineStep = typeof renderCache?.pipeline_step === "string" ? renderCache.pipeline_step : null;
      }
    }
    let uploadedNarration = null;
    if (state.data?.voice_id === "voiceover" && state.data.narration_sound_id) {
      const sound = await db.from("comfyTR_background_sounds").select("id,name,duration,storage_path")
        .eq("id", state.data.narration_sound_id).eq("owner_id", user.id).eq("status", "ready").maybeSingle();
      if (sound.error) throw sound.error;
      if (sound.data?.storage_path) uploadedNarration = { id: sound.data.id, name: sound.data.name,
        duration: sound.data.duration, audioUrl: await signedMediaUrl(sound.data.storage_path) };
    }
    const balance = await falBalance();
    return Response.json({ uploadedNarration, referenceBriefs: store.briefs, images: await previewImages(store), duration: state.data?.narration_manifest?.duration, prepared: Boolean(state.data), narration: state.data?.narration_text ?? null, voiceId: state.data?.voice_id ?? null,
      backgroundAudioEnabled: state.data?.background_audio_enabled ?? true,
      animateScenesEnabled: renderCache?.animate_scenes_enabled === true,
      animatedScenesAvailable: falBalanceSufficient(balance),
      freeMotionRendersRemaining: Math.max(0, 3 - (freeMotionUsed ?? 0)),
      pipelineStep,
      pipelineError: typeof renderCache?.pipeline_error === "string" ? renderCache.pipeline_error : null,
      plan: state.data?.creative_plan ?? null, versions: output }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return apiError(error); }
}
