import "server-only";
import { z } from "zod";
import { generateRemotionFiles, generateSceneImages, generateSceneVideos, generateBackgroundAudio, summarizeMotionRenderError } from "@/lib/server/motion-graphics";
import { submitMotionRender } from "@/lib/server/motion-graphics-worker";
import { apiError, authorizedProject, checkOrigin } from "../shared";
import { adminClient } from "@/lib/server/admin";
import { isPlatformAdmin } from "@/lib/server/billing-access";
import { liveNgnPerUsd } from "@/lib/server/exchange-rate";
import { falBalance, falBalanceSufficient } from "@/lib/server/fal-audio";

const MOTION_RENDER_NGN = 500;
const FREE_MOTION_RENDERS = 3;

export const runtime = "nodejs";
export const maxDuration = 540;
const schema = z.object({
  projectId: z.uuid(),
  instruction: z.string().trim().max(1200).default(""),
  generateSceneImages: z.boolean().default(true),
  animateScenes: z.boolean().default(false),
  backgroundAudioEnabled: z.boolean().optional(),
  fromVersionId: z.uuid().optional(),
}).strict();

export async function POST(request: Request) {
  try {
    if (!process.env.VASTAI_API_KEY?.trim())
      return Response.json({ error: "Vast is not configured (VASTAI_API_KEY missing)." }, { status: 503 });
    if (!process.env.VAST_MOTION_ENDPOINT_ID || !Number.isInteger(Number(process.env.VAST_MOTION_ENDPOINT_ID)))
      return Response.json({ error: "Motion render endpoint is not configured (VAST_MOTION_ENDPOINT_ID missing)." }, { status: 503 });
    checkOrigin(request);
    const input = schema.parse(await request.json());
    const { user, project, references } = await authorizedProject(request, input.projectId);
    if (references.some(reference => !reference.description?.trim())) return Response.json({
      code: "REFERENCE_BRIEFS_REQUIRED",
      error: "Add an image brief to every reference image before creating or updating your video plan.",
    }, { status: 400 });
    const db = adminClient();
    const { data: session, error } = await db.from("comfyTR_motion_graphics_projects").select("*")
      .eq("project_id", input.projectId).eq("owner_id", user.id).maybeSingle();
    if (error) throw error;
    if (!session) throw new Error("Create a scene plan before rendering.");
    if (input.animateScenes && !falBalanceSufficient(await falBalance()))
      return Response.json({ error: "Animated backgrounds are temporarily unavailable (fal.ai balance too low)." }, { status: 503 });

    const existingCache = session.render_cache as Record<string, unknown> | null;
    if (existingCache?.pipeline_step) {
      const startedAt = existingCache.pipeline_started_at as string | undefined;
      const elapsed = startedAt ? Date.now() - new Date(startedAt).getTime() : 0;
      if (elapsed < 10 * 60 * 1000)
        return Response.json({ error: "A render is already in progress. Please wait for it to finish." }, { status: 409 });
      await db.from("comfyTR_motion_graphics_projects").update({ render_cache: null, updated_at: new Date().toISOString() })
        .eq("project_id", input.projectId).eq("owner_id", user.id);
    }

    if (!isPlatformAdmin(user)) {
      const { count, error: claimErr } = await db.from("comfyTR_free_motion_claims")
        .select("id", { count: "exact", head: true }).eq("owner_id", user.id);
      if (claimErr) throw claimErr;
      const usedFree = count ?? 0;
      if (usedFree < FREE_MOTION_RENDERS) {
        await db.from("comfyTR_free_motion_claims").insert({ owner_id: user.id, project_id: input.projectId });
      } else {
        const rate = await liveNgnPerUsd();
        const chargeCents = Math.ceil(MOTION_RENDER_NGN / rate * 100);
        const { data: wallet } = await db.from("comfyTR_wallets").select("balance_cents,reserved_cents")
          .eq("owner_id", user.id).maybeSingle();
        const available = (wallet?.balance_cents ?? 0) - (wallet?.reserved_cents ?? 0);
        if (available < chargeCents)
          return Response.json({ error: `Insufficient balance. This render costs ₦${MOTION_RENDER_NGN} (~$${(chargeCents / 100).toFixed(2)}). Please top up your wallet.` }, { status: 402 });
        const { error: deductErr } = await db.rpc("comfyTR_deduct_wallet", { owner_uuid: user.id, amount_cents: chargeCents });
        if (deductErr) return Response.json({ error: "Could not charge your wallet. Please try again." }, { status: 402 });
      }
    }

    const bgAudio = input.backgroundAudioEnabled ?? session.background_audio_enabled ?? true;
    if (input.backgroundAudioEnabled !== undefined && input.backgroundAudioEnabled !== session.background_audio_enabled) {
      await db.from("comfyTR_motion_graphics_projects").update({ background_audio_enabled: bgAudio, updated_at: new Date().toISOString() })
        .eq("project_id", input.projectId).eq("owner_id", user.id);
    }
    let previousFiles: Array<{ path: string; content: string }> | undefined;
    if (input.fromVersionId) {
      const { data: fromVersion } = await db.from("comfyTR_motion_graphics_versions").select("source_files,status")
        .eq("id", input.fromVersionId).eq("project_id", input.projectId).eq("owner_id", user.id).single();
      if (!fromVersion || fromVersion.status !== "completed")
        throw new Error("The selected version is not available for branching.");
      previousFiles = fromVersion.source_files as Array<{ path: string; content: string }>;
    } else {
      const { data: previous } = await db.from("comfyTR_motion_graphics_versions").select("source_files,status")
        .eq("project_id", input.projectId).eq("owner_id", user.id).order("revision", { ascending: false }).limit(1).maybeSingle();
      previousFiles = previous?.source_files as Array<{ path: string; content: string }> | undefined;
    }
    if (input.instruction && !previousFiles)
      throw new Error("A prompt update needs a completed version to revise.");

    const enc = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        let closed = false;
        const safeEnqueue = (chunk: Uint8Array) => { if (!closed) controller.enqueue(chunk); };
        const safeClose = () => { if (!closed) { closed = true; controller.close(); } };
        const send = (step: string, detail?: string) =>
          safeEnqueue(enc.encode(JSON.stringify({ step, ...(detail ? { detail } : {}) }) + "\n"));
        let heartbeat: ReturnType<typeof setInterval> | undefined;
        const startHeartbeat = () => {
          clearInterval(heartbeat);
          heartbeat = setInterval(() => safeEnqueue(enc.encode("\n")), 15_000);
        };
        const stopHeartbeat = () => clearInterval(heartbeat);
        const prefs = { animate_scenes_enabled: input.animateScenes };
        const pipelineStartedAt = new Date().toISOString();
        const clearPipeline = () =>
          db.from("comfyTR_motion_graphics_projects").update({
            render_cache: prefs, updated_at: new Date().toISOString(),
          }).eq("project_id", input.projectId).eq("owner_id", user.id).eq("render_cache->>pipeline_started_at", pipelineStartedAt);
        try {
          startHeartbeat();
          const words = session.narration_manifest.words as Array<{ text: string; start: number; end: number }>;
          const plan = session.creative_plan;
          const persistStep = (step: string) =>
            db.from("comfyTR_motion_graphics_projects").update({
              render_cache: { ...prefs, pipeline_step: step, pipeline_started_at: pipelineStartedAt },
              updated_at: new Date().toISOString(),
            }).eq("project_id", input.projectId).eq("owner_id", user.id);

          type CachedRender = {
            sceneImages: Awaited<ReturnType<typeof generateSceneImages>>;
            sceneVideos: Awaited<ReturnType<typeof generateSceneVideos>>;
            backgroundAudio: Awaited<ReturnType<typeof generateBackgroundAudio>> | undefined;
            files: Array<{ path: string; content: string }>;
            instruction: string;
            animateScenes: boolean;
            bgAudio: boolean;
          };
          const cache = session.render_cache as CachedRender | null;
          const cacheHit = cache
            && cache.instruction === input.instruction
            && cache.animateScenes === input.animateScenes
            && cache.bgAudio === bgAudio;

          let sceneImages: CachedRender["sceneImages"];
          let sceneVideos: CachedRender["sceneVideos"];
          let backgroundAudio: CachedRender["backgroundAudio"];
          let files: CachedRender["files"];

          if (cacheHit) {
            send("images", "cached");
            if (cache.bgAudio) send("audio", "cached");
            send("source", "cached");
            sceneImages = cache.sceneImages;
            sceneVideos = cache.sceneVideos;
            backgroundAudio = cache.backgroundAudio;
            files = cache.files;
          } else {
            send("images", `0/${plan.scenes.length}`);
            await persistStep("images");
            sceneImages = input.generateSceneImages
              ? await generateSceneImages(plan.scenes, user.id, input.projectId, (done, total) => send("images", `${done}/${total}`)) : [];

            const animatable = plan.scenes.filter((s: { animate?: boolean }) => s.animate !== false);
            if (input.animateScenes && sceneImages.length > 0 && animatable.length > 0) {
              send("videos", `0/${animatable.length}`);
              await persistStep("videos");
            }
            sceneVideos = input.animateScenes && sceneImages.length > 0
              ? await generateSceneVideos(sceneImages, plan.scenes, user.id, input.projectId, (done, total) => send("videos", `${done}/${total}`)) : [];

            const narrationDuration = Number((session.narration_manifest as { duration: number }).duration);
            if (bgAudio) {
              send("audio");
              await persistStep("audio");
            }
            backgroundAudio = bgAudio
              ? await generateBackgroundAudio(plan, narrationDuration, user.id, input.projectId) : undefined;

            send("source");
            await persistStep("source");
            const { data: failedVersions, error: failedVersionsError } = await db.from("comfyTR_motion_graphics_versions")
              .select("revision,error").eq("project_id", input.projectId).eq("owner_id", user.id).eq("status", "failed")
              .not("error", "is", null).order("revision", { ascending: true });
            if (failedVersionsError) throw failedVersionsError;
            const previousRenderFailures = (failedVersions ?? []).map(row => ({
              revision: row.revision,
              summary: summarizeMotionRenderError(row.error),
            }));
            files = await generateRemotionFiles({ prompt: project.story, narration: session.narration_text, duration: Number(session.narration_manifest.duration),
              words, plan, instruction: input.instruction, previousFiles, previousRenderFailures, references, sceneImages, sceneVideos, backgroundAudio },
              { distinctId: user.id, sessionId: input.projectId, traceId: crypto.randomUUID() });

            await db.from("comfyTR_motion_graphics_projects").update({
              render_cache: { ...prefs, sceneImages, sceneVideos, backgroundAudio, files, instruction: input.instruction, animateScenes: input.animateScenes, bgAudio, pipeline_step: "source", pipeline_started_at: pipelineStartedAt } satisfies CachedRender & { pipeline_step: string; pipeline_started_at: string } & Record<string, unknown>,
              updated_at: new Date().toISOString(),
            }).eq("project_id", input.projectId).eq("owner_id", user.id);
          }

          const sound = session.narration_sound_id ? await db.from("comfyTR_background_sounds").select("storage_path")
            .eq("id", session.narration_sound_id).eq("owner_id", user.id).eq("status", "ready").single() : null;
          if (sound && (sound.error || !sound.data?.storage_path)) throw new Error("The prepared narration audio is unavailable.");
          if (Number((session.narration_manifest as { duration: number }).duration) > 300)
            throw new Error("Motion graphics must be five minutes or shorter.");
          const { data: maxRev } = await db.from("comfyTR_motion_graphics_versions").select("revision")
            .eq("project_id", input.projectId).eq("owner_id", user.id).order("revision", { ascending: false }).limit(1).maybeSingle();
          const revision = (maxRev?.revision ?? session.current_revision as number) + 1;

          send("render");
          await persistStep("render");
          const result = await submitMotionRender({ owner: user.id, projectId: input.projectId, revision,
            repairAttempt: 0, files, narrationPath: sound?.data?.storage_path ?? null,
            references: references.slice(0, 8).map(ref => ({ id: ref.id, storagePath: ref.storagePath })),
            sceneImages, sceneVideos, words, plan, instruction: input.instruction, backgroundAudioEnabled: bgAudio, backgroundAudio });

          await db.from("comfyTR_motion_graphics_projects").update({ render_cache: prefs, updated_at: new Date().toISOString() })
            .eq("project_id", input.projectId).eq("owner_id", user.id);
          stopHeartbeat();
          safeEnqueue(enc.encode(JSON.stringify({ ...result, status: "queued" }) + "\n"));
          safeClose();
        } catch (error: unknown) {
          stopHeartbeat();
          try {
            const cleared = await clearPipeline();
            if (cleared.error) console.error("Motion pipeline cleanup deferred", { code: cleared.error.code });
          } catch { console.error("Motion pipeline cleanup deferred"); }
          const raw = error instanceof Error ? error.message
            : typeof error === "object" && error !== null && "message" in error ? String((error as { message: unknown }).message)
            : typeof error === "string" ? error : "Motion graphics render failed.";
          console.error("[motion-render]", raw, error);
          const safe = raw.length < 220 && !/api.key|api_key|token|secret|bearer|credential/i.test(raw) ? raw : "Motion Graphics is temporarily unavailable.";
          safeEnqueue(enc.encode(JSON.stringify({ error: safe }) + "\n"));
          safeClose();
        }
      },
    });
    return new Response(stream, { status: 200, headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
  } catch (error) {
    console.error("[motion-render]", error instanceof Error ? error.message : error);
    return apiError(error);
  }
}
