import { logRouteCall } from "@/lib/server/debug-log";
import { requestOrigin } from "@/lib/request-origin";
import { applyDefaultSubtitles } from "@/lib/server/subtitles";
import { dialogueMismatch } from "@/lib/clip-dialogue";
import { clipReferenceMentionError } from "@/lib/server/clip-reference-validation";
import { narrationGenerationError } from "@/lib/narration";
import { validateNarrationAudio } from "@/lib/server/clip-narration";
import { applyClipNarration } from "@/lib/server/apply-narration";
import { spokenLines } from "@/lib/clip-dialogue";
import type { NarratorVoice } from "@/lib/narration";
import { isR2Media, downloadVideo } from "@/lib/server/video-storage";

import { z } from "zod";
import { accountGpuGenerationEnabled } from "@/lib/account-gpu-policy";
import { after } from "next/server";
import { renderActor } from "@/lib/server/internal-render";
import type { SupabaseClient } from "@supabase/supabase-js";
import { authenticatedClient } from "@/lib/server/render-auth";
import { recordAcceptedRender } from "@/lib/server/render-submission";
import { isPaidGenerationEnabled, isPlatformAdmin } from "@/lib/server/billing-access";
import { liveNgnPerUsd } from "@/lib/server/exchange-rate";
import { recordUsage } from "@/lib/server/generation-usage";
import { configuredRate } from "@/lib/admin-analytics";
import { getVolumeObject, listChainSegments } from "@/lib/server/runpod-volume";
import { clipRenderDuration, dimensions, modelForRenderProfile, normalizeRenderSteps } from "@/lib/render-workflow";
import type { Project } from "@/lib/studio-model";
import { VOICE_REFERENCE_BUCKET } from "@/lib/supabase";
import { deleteRenderPayload, deleteVideos, putRenderPayload, r2VideoPath, publicVideoUrl, uploadVideo } from "@/lib/server/video-storage";
import { dispatchUntilAssigned, dispatchVastJob, prepareRenderDelivery, type RenderJobRow, failStalledVastJob } from "@/lib/server/vast-dispatch";
import { adminClient } from "@/lib/server/admin";
import { isRenderProfileConfigured, usesManagedVastVolumeWorkers, vastMarketSnapshot, type RenderProfile } from "@/lib/server/vast-render";
import { cleanupAfterVideoChange } from "@/lib/server/video-cleanup";
import { canStartVideoGeneration, VIDEO_GENERATION_LAUNCH_MESSAGE } from "@/lib/generation-launch";
import { REALISM_DIRECTION } from "@/lib/visual-directions";
import { effectiveMotionAdapter, assertSamplingSettings, assertSamplingGraph, samplingSettings, type MotionAdapter, type SamplingPreset } from "@/lib/render-sampling";

export const runtime = "nodejs";
export const maxDuration = 300;

const PLATFORM_VOICE_BUCKET = "comfytr-platform-voices";
const JOBS = "comfyTR_render_jobs";
const CLIPS = "comfyTR_clips";
const STANDARD_CLIP_NGN = 100;
const FAST_CLIP_NGN = 200;
const RUNPOD_WORKER_RATE_USD_PER_SECOND = Number(
  process.env.RUNPOD_WORKER_RATE_USD_PER_SECOND ?? 0.00019,
);

async function fixedClipChargeCents(fast: boolean) {
  const ngn = fast ? FAST_CLIP_NGN : STANDARD_CLIP_NGN;
  const rate = await liveNgnPerUsd();
  return Math.ceil(ngn / rate * 100);
}

function finalCharge(job: { fixed_charge_cents?: number | null }, runtimeMs: number) {
  if (job.fixed_charge_cents != null) return job.fixed_charge_cents;
  const hourlyCents = Number(process.env.RUNPOD_GPU_RATE_CENTS_PER_HOUR ?? 58);
  const marginCents = Number(process.env.CLIPWEAVE_MARGIN_CENTS ?? 30);
  return Math.max(1, Math.ceil((runtimeMs / 3_600_000) * hourlyCents)) + marginCents;
}
const renderImageSchema = z.object({
  name: z.string().min(1).max(255),
  image: z.string().min(1).optional(),
  path: z.string().min(1).max(1024).optional(),
}).refine((image) => Boolean(image.image) !== Boolean(image.path), {
  message: "Each reference must provide either image data or an owned storage path.",
});
const submitSchema = z.object({
  rentalId: z.uuid().nullish(),
  projectId: z.uuid(),
  clipId: z.uuid(),
  workflow: z.record(z.string(), z.unknown()),
  images: z.array(renderImageSchema).max(9).optional(),
  audios: z.array(
    z.object({ name: z.string().min(1).max(255), path: z.string().min(1).max(512) }),
  ).max(3).optional(),
});
const ALLOWED_NODES = new Set([
  "UNETLoader",
  "CLIPLoader",
  "VAELoader",
  "PrimitiveStringMultiline",
  "LoadImage",
  "LoadAudio",
  "MiniMaxH3PromptPackBridge",
  "MiniMaxH3ReferencePackBridge",
  "MiniMaxH3Extender",
  "MiniMaxH3MotionContextDiskFinalDecode",
  "MiniMaxH3SigmaShift",
]);

function assertClipWeaveWorkflow(
  workflow: Record<string, unknown>,
  clipId: string,
  images: { name: string; image: string }[],
  audios: { name: string; path: string }[],
  samplingPreset: SamplingPreset,
  motionAdapter: MotionAdapter,
  realism: boolean,
) {
  normalizeRenderSteps(workflow, samplingPreset);
  const nodes = Object.values(workflow) as {
    class_type?: unknown;
    inputs?: Record<string, unknown>;
  }[];
  if (!nodes.length || nodes.length > 40)
    throw new Error("The assembled workflow has an invalid node count.");
  if (nodes.some((node) => !ALLOWED_NODES.has(String(node.class_type))))
    throw new Error("The assembled workflow contains an unsupported node.");
  const extender = nodes.find(
    (node) => node.class_type === "MiniMaxH3Extender",
  );
  const output = nodes.find(
    (node) => node.class_type === "MiniMaxH3MotionContextDiskFinalDecode",
  );
  if (
    !extender?.inputs ||
    extender.inputs.run_mode !== "clip_by_clip" ||
    Number(extender.inputs.steps) !== samplingSettings(samplingPreset).steps ||
    extender.inputs.resolution_mode !== "manual" ||
    !output?.inputs ||
    output.inputs.output_directory !== "" ||
    output.inputs.codec !== "H.264" ||
    output.inputs.filename_prefix !== `clipweave-${clipId}`
  )
    throw new Error("The assembled workflow has unsafe generation settings.");
  assertSamplingSettings(extender.inputs, samplingPreset, motionAdapter, realism);
  assertSamplingGraph(workflow, samplingPreset);
  const names = new Set(images.map((image) => image.name));
  for (const image of images) {
    if (!/^data:image\/(?:png|jpeg|webp);base64,/i.test(image.image))
      throw new Error("Reference images must be encoded image data.");
  }
  const audioNames = new Set(audios.map((audio) => audio.name));
  for (const audio of audios)
    if (!/^(?:[-\w]+\/[-\w]+|platform\/[0-9a-f-]{36}|personal\/[0-9a-f-]{36}|r2:(?:audio\/references|voice-references)\/[0-9a-f-]{36}\/[0-9a-f-]{36})\/voice\.(?:wav|mp3|m4a|ogg|flac)$/i.test(audio.path))
      throw new Error("A voice reference path is invalid.");
  for (const node of nodes.filter((item) => item.class_type === "LoadImage"))
    if (!names.has(String(node.inputs?.image ?? "")))
      throw new Error("A workflow image is missing from the request.");
  for (const node of nodes.filter((item) => item.class_type === "LoadAudio"))
    if (!audioNames.has(String(node.inputs?.audio ?? "")))
      throw new Error("A workflow voice reference is missing from the request.");
}

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  return !!origin && origin === requestOrigin(request);
}

function runpod() {
  const key = process.env.RUNPOD_MINIMAX_ENDPOINT_API_KEY;
  const endpoint = process.env.RUNPOD_MINIMAX_ENDPOINT_ID;
  if (!key || !endpoint)
    throw new Error("RunPod is not configured on this deployment.");
  return { key, endpoint };
}

// Vast is the production provider. RunPod is used only when explicitly chosen,
// so a deployment or environment missing the setting can never fall back to
// it silently (a stray RunPod job was seen on 2026-09-25).
function renderProvider() {
  return process.env.CLIPWEAVE_RENDER_PROVIDER === "runpod" ? "runpod" : "vast";
}

class RunpodRequestError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function voiceMimeType(path: string) {
  const extension = path.split(".").pop()?.toLowerCase();
  return extension === "mp3" ? "audio/mpeg"
    : extension === "m4a" ? "audio/mp4"
      : extension === "ogg" ? "audio/ogg"
        : extension === "flac" ? "audio/flac" : "audio/wav";
}

function imageMimeType(path: string) {
  const extension = path.split(".").pop()?.toLowerCase();
  return extension === "png" ? "image/png" : extension === "webp" ? "image/webp" : "image/jpeg";
}

async function prepareReferenceImages(
  client: SupabaseClient,
  userId: string,
  images: Array<{ name: string; image?: string; path?: string }>,
) {
  return Promise.all(images.map(async (image) => {
    if (image.image) return { name: image.name, image: image.image };
    const path = image.path!;
    if (!path.startsWith(`r2:references/${userId}/`))
      throw new Error("A reference image does not belong to this account.");
    const bytes = Buffer.from(await downloadVideo(client, path));
    if (!bytes.length || bytes.length > 15 * 1024 * 1024)
      throw new Error("A selected reference image is invalid.");
    return { name: image.name, image: `data:${imageMimeType(path)};base64,${bytes.toString("base64")}` };
  }));
}
async function prepareVoiceReferences(
  client: SupabaseClient,
  userId: string,
  audios: { name: string; path: string }[],
) {
  return Promise.all(audios.map(async (audio) => {
    const personalMatch = /^personal\/([0-9a-f-]{36})\/voice\.wav$/i.exec(audio.path);
    if (personalMatch) {
      const service = (await import("@/lib/server/admin")).adminClient();
      const { data: voice, error: voiceError } = await service.from("comfyTR_user_voices").select("storage_path").eq("id", personalMatch[1]).eq("owner_id", userId).eq("status", "ready").maybeSingle();
      if (voiceError || !voice?.storage_path) throw new Error("The selected personal voice is unavailable.");
      const legacy = isR2Media(voice.storage_path) ? null : await service.storage.from("comfytr-user-voices").download(voice.storage_path);
      if (legacy?.error || (!isR2Media(voice.storage_path) && !legacy?.data)) throw new Error("The selected personal voice is unavailable.");
      const bytes = isR2Media(voice.storage_path) ? Buffer.from(await downloadVideo(service, voice.storage_path)) : Buffer.from(await legacy!.data!.arrayBuffer());
      if (!bytes.length || bytes.length > 12 * 1024 * 1024) throw new Error("The selected personal voice is invalid.");
      return { name: audio.name, audio: `data:audio/wav;base64,${bytes.toString("base64")}` };
    }    const platformMatch = /^platform\/([0-9a-f-]{36})\/voice\.wav$/i.exec(audio.path);
    if (platformMatch) {
      const service = (await import("@/lib/server/admin")).adminClient();
      const { data: voice, error: voiceError } = await service
        .from("comfyTR_platform_voices")
        .select("storage_path,status")
        .eq("id", platformMatch[1])
        .eq("status", "ready")
        .single();
      if (voiceError || !voice?.storage_path)
        throw new Error("The selected platform voice is unavailable.");
      const legacy = isR2Media(voice.storage_path) ? null : await service.storage.from(PLATFORM_VOICE_BUCKET).download(voice.storage_path);
      if (legacy?.error || (!isR2Media(voice.storage_path) && !legacy?.data)) throw new Error("The selected platform voice is unavailable.");
      const bytes = isR2Media(voice.storage_path) ? Buffer.from(await downloadVideo(service, voice.storage_path)) : Buffer.from(await legacy!.data!.arrayBuffer());
      if (!bytes.length || bytes.length > 12 * 1024 * 1024)
        throw new Error("The selected platform voice is invalid.");
      return { name: audio.name, audio: `data:audio/wav;base64,${bytes.toString("base64")}` };
    }
    const isPrivateR2Reference = audio.path.startsWith(`r2:audio/references/${userId}/`) || audio.path.startsWith(`r2:voice-references/${userId}/`);
    if (!isPrivateR2Reference && !audio.path.startsWith(`${userId}/`))
      throw new Error("A voice reference does not belong to this account.");
    const legacy = isPrivateR2Reference ? null : await client.storage
      .from(VOICE_REFERENCE_BUCKET)
      .download(audio.path);
    if (legacy?.error || (!isPrivateR2Reference && !legacy?.data)) throw new Error("A selected voice reference is unavailable.");
    const bytes = isPrivateR2Reference ? Buffer.from(await downloadVideo(client, audio.path)) : Buffer.from(await legacy!.data!.arrayBuffer());
    if (!bytes.length || bytes.length > 12 * 1024 * 1024)
      throw new Error("A selected voice reference is invalid.");
    return {
      name: audio.name,
      audio: `data:${voiceMimeType(audio.path)};base64,${bytes.toString("base64")}`,
    };
  }));
}

function renderFailureMessage(rawError: unknown, status: string) {
  const raw = typeof rawError === "string" ? rawError.trim() : "";
  const normalized = raw.toLowerCase();
  const memoryFailure =
    /(?:cuda|gpu).*(?:out of memory|oom)|out of memory|cublas_status_alloc_failed/.test(normalized) ||
    // ComfyUI loses its HTTP/WebSocket connection when the rendering process is
    // terminated. In this H3 worker, the observed cause is GPU-memory exhaustion.
    /comfyui http unreachable during websocket reconnect/.test(normalized);

  if (memoryFailure) {
    return "This render ran out of GPU memory before it could finish. Try a shorter duration, fewer reference images, or Draft quality, then generate again.";
  }
  return raw || `RunPod job ended with status ${status || "unknown"}.`;
}

async function runpodRequest(url: string, key: string, init?: RequestInit) {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      cache: "no-store",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        ...init?.headers,
      },
    });
  } catch {
    throw new Error("Could not reach RunPod to confirm this request. Please try again.");
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new RunpodRequestError(
      response.status,
      typeof result.error === "string"
        ? result.error
        : `RunPod request failed (${response.status}).`,
    );
  return result as Record<string, unknown>;
}

async function handlePost(request: Request) {
  try {
    // Browsers must be same-origin; the server's signed full-story calls are not.
    const { client, user, internal } = await renderActor(request);
    if (!internal && !sameOrigin(request))
      return Response.json(
        { error: "Same-origin requests required." },
        { status: 403 },
      );
    // Planning remains available before launch. Only the request that starts a
    // paid GPU render is held back, and the verified owner keeps access.
    if (!canStartVideoGeneration(isPlatformAdmin(user)))
      return Response.json({ error: VIDEO_GENERATION_LAUNCH_MESSAGE }, { status: 403 });
    const input = submitSchema.parse(await request.json());
    const { data: project, error: projectError } = await client.from("comfyTR_projects")
      .select("ratio,style,sampling_preset,motion_adapter,project_kind,default_narrator_voice,generation_speed").eq("id", input.projectId).eq("owner_id", user.id).single();
    if (projectError || !project) throw new Error("Project output settings could not be read.");
    if (project.project_kind === "motion_graphics")
      return Response.json({ error: "Motion Graphics projects must be rendered by the motion worker." }, { status: 409 });
    const samplingPreset: SamplingPreset = project.sampling_preset === "ref2va-turbo-8step" ? "ref2va-turbo-8step" : project.sampling_preset === "baseline" ? "baseline" : "ref2va-16step";
    const motionAdapter = effectiveMotionAdapter({ kind: project.project_kind, motionAdapter: project.motion_adapter === "natural" ? "natural" : "none" });
    const preparedImages = await prepareReferenceImages(client, user.id, input.images ?? []);
    assertClipWeaveWorkflow(input.workflow, input.clipId, preparedImages, input.audios ?? [], samplingPreset, motionAdapter, project.style === REALISM_DIRECTION);
    const preparedAudios = await prepareVoiceReferences(client, user.id, input.audios ?? []);
    const { data: clip, error: clipError } = await client
      .from(CLIPS)
      .select("id,project_id,status,description,pending_description,requested_change,reference_ids,narration_text,narrator_voice,duration,technical_prompt,continuity_stale,suggested_references,quality,render_profile")
      .eq("id", input.clipId)
      .eq("project_id", input.projectId)
      .eq("owner_id", user.id)
      .single();
    if (clipError || !clip)
      return Response.json({ error: "Clip not found." }, { status: 404 });
    const narrationError = narrationGenerationError(project.project_kind, { technicalPrompt: clip.technical_prompt, narrationText: clip.narration_text });
    if (narrationError) return Response.json({ error: narrationError }, { status: 409 });
    const narrator = project.default_narrator_voice as NarratorVoice | null;
    if (project.project_kind === "narration" && narrator?.engine === "elevenlabs") {
      try { await validateNarrationAudio(user.id, input.projectId, narrator.elevenVoiceId,
        spokenLines(clip.technical_prompt ?? "").join(" "), (clip.narrator_voice as NarratorVoice | null)?.audio, Number(clip.duration)); }
      catch { return Response.json({ error: "This clip’s narration is missing, changed or unavailable. Update narration before generating video." }, { status: 409 }); }
    }
    if (clip.pending_description || clip.requested_change || clip.continuity_stale)
      return Response.json({ error: "Update this clip’s prompt before generating. Your reference or scene changes have not been compiled yet." }, { status: 409 });
    const referenceError = await clipReferenceMentionError(client, user.id, input.projectId, clip.description, clip.reference_ids ?? []);
    if (referenceError) return Response.json({ error: referenceError }, { status: 409 });
    if (preparedImages.length < (clip.reference_ids?.length ?? 0))
      return Response.json({ error: "The render is missing this clip’s reference images. Reload the project and try again." }, { status: 409 });
    if (clip.suggested_references?.length)
      return Response.json({ error: "Add or remove suggested references before rendering." }, { status: 409 });
    const clipQuality = clip.quality === "draft" || clip.quality === "high" ? clip.quality : "standard";
    const renderProfile: RenderProfile = clip.render_profile === "enhanced" ? "enhanced" : "standard";
    if (renderProfile === "enhanced" && !isPlatformAdmin(user))
      return Response.json({ error: "Enhanced motion fidelity is coming soon. Please choose Standard." }, { status: 409 });
    if (renderProvider() === "vast" && !isRenderProfileConfigured(renderProfile))
      return Response.json({ error: "Enhanced motion fidelity is not configured yet. Please choose Standard." }, { status: 409 });
    // Premium settings remain admin-only during testing.
    if (clipQuality === "high" && !isPlatformAdmin(user))
      return Response.json({ error: "High quality is temporarily unavailable. Choose Draft or Standard for this clip." }, { status: 409 });
    const [width, height] = dimensions(project.ratio as Project["ratio"], clipQuality);
    for (const node of Object.values(input.workflow) as { class_type: string; inputs: Record<string, unknown> }[]) {
      if (node.class_type === "UNETLoader") node.inputs.unet_name = modelForRenderProfile(renderProfile);
      if (node.class_type === "MiniMaxH3Extender") {
        node.inputs.width = width;
        node.inputs.height = height;
        const plan = JSON.parse(String(node.inputs.clips_json));
        const target = plan.clips.at(-1);
        if (target?.id !== clip.id) throw new Error("The assembled workflow targets a different clip.");
        target.duration = clipRenderDuration(project.project_kind, clip.duration);
        node.inputs.clips_json = JSON.stringify(plan);
      }
    }
    if (!clip.technical_prompt || clip.continuity_stale)
      return Response.json(
        { error: "Compile this clip and resolve continuity before rendering." },
        { status: 409 },
      );

    const mismatch = dialogueMismatch(clip.description, clip.technical_prompt);
    if (mismatch) return Response.json({ error: mismatch }, { status: 409 });

    // Which chain this clip belongs to decides its cache directory, so it is
    // derived here from stored order rather than trusted from the browser. A
    // clip that does not continue the previous one starts a new chain, and the
    // first clip always starts one.
    const { data: ordered, error: orderError } = await client
      .from(CLIPS)
      .select("id,continues_previous,quality,render_profile,continuity_stale,generation_speed")
      .eq("project_id", input.projectId)
      .eq("owner_id", user.id)
      .order("position");
    if (orderError || !ordered?.length)
      return Response.json(
        { error: "This project's clips could not be read." },
        { status: 409 },
      );
    let chainIndex = -1;
    let chainStart = 0;
    let targetPosition = -1;
    for (const [position, row] of ordered.entries()) {
      if (position === 0 || row.continues_previous === false) {
        chainIndex += 1;
        chainStart = position;
      }
      if (row.id === input.clipId) {
        targetPosition = position;
        break;
      }
    }
    if (targetPosition < 0)
      return Response.json({ error: "Clip is not in this project's render order." }, { status: 409 });
    const fastGeneration = isPlatformAdmin(user) && (ordered[chainStart].generation_speed ?? project.generation_speed) === "fast";
    if (fastGeneration && (renderProvider() !== "vast" || !usesManagedVastVolumeWorkers()))
      return Response.json({ error: "Fast generation requires Vast datacenter rendering." }, { status: 409 });
    if (ordered.slice(chainStart, targetPosition + 1).some(
      (row) => (row.quality === "draft" || row.quality === "high" ? row.quality : "standard") !== clipQuality,
    ))
      return Response.json(
        { error: "Continued clips must use one quality setting. Regenerate this chain from its first clip to change it." },
        { status: 409 },
      );
    if (ordered.slice(chainStart, targetPosition + 1).some(
      (row) => (row.render_profile === "enhanced" ? "enhanced" : "standard") !== renderProfile,
    ))
      return Response.json(
        { error: "Continued clips must use one motion fidelity setting. Regenerate this chain from its first clip to change it." },
        { status: 409 },
      );
    if (ordered.slice(chainStart, targetPosition).some((row) => row.continuity_stale))
      return Response.json(
        { error: "Regenerate the earlier clips in this take after changing Motion fidelity." },
        { status: 409 },
      );

    const cacheNamespace = `${user.id}:${input.projectId}:${chainIndex}:${renderProfile}${project.style === REALISM_DIRECTION ? ":realism-people-v1" : ""}${motionAdapter === "natural" ? ":natural-v2-strength-05" : ""}`;
    if (motionAdapter === "natural" && targetPosition > chainStart) {
      const prefixIds = ordered.slice(chainStart, targetPosition).map(row => row.id);
      const { data: prefixJobs, error: prefixError } = await client.from(JOBS)
        .select("clip_id,cache_namespace").eq("owner_id", user.id).eq("project_id", input.projectId)
        .in("clip_id", prefixIds).eq("status", "completed").order("created_at", { ascending: false });
      if (prefixError) throw prefixError;
      const latest = new Map<string, string>();
      for (const previous of prefixJobs ?? []) if (!latest.has(previous.clip_id)) latest.set(previous.clip_id, previous.cache_namespace);
      if (prefixIds.some(id => latest.get(id) !== cacheNamespace))
        return Response.json({ error: "This take uses an earlier motion setting. Create a new project version, or regenerate this take from its first clip, to use Motion Continuity Repair at 0.5." }, { status: 409 });
    }
    const chargeCents = isPlatformAdmin(user) ? null : await fixedClipChargeCents(fastGeneration);
    const { data: job, error: jobError } = await adminClient()
      .from(JOBS)
      .insert({
        project_id: input.projectId,
        clip_id: input.clipId,
        owner_id: user.id,
        cache_namespace: cacheNamespace,
        render_profile: renderProfile,
        fixed_charge_cents: chargeCents,
      })
      .select("id")
      .single();
    if (jobError)
      return Response.json(
        {
          error:
            jobError.code === "23505"
              ? "This project already has an active render."
              : jobError.message,
        },
        { status: 409 },
      );

    const vast = renderProvider() === "vast";
    if ((vast && accountGpuGenerationEnabled()) || input.rentalId) {
      try {
        if (!vast) throw new Error("GPU rentals require a Vast render.");
        const { attachGpuRental } = await import("@/lib/server/gpu-rentals");
        if (input.rentalId) await attachGpuRental(user.id,input.rentalId,job.id,true);
        else await (await import("@/lib/server/account-gpu-rental")).ensureAccountGpuRental(user.id,job.id,renderProfile,fastGeneration);
      } catch(error) {
        const message=error instanceof Error ? error.message : "Rental unavailable.";
        await adminClient().from(JOBS).update({status:"cancelled",error_message:message}).eq("id",job.id);
        const missing=message.match(/INSUFFICIENT_FUNDS:(\d+)/);
        return Response.json({error:missing ? `Add $${(Number(missing[1])/100).toFixed(2)} to continue this rental.` : message},{status:missing?402:409});
      }
    } else if (!vast && isPaidGenerationEnabled() && !isPlatformAdmin(user)) {
      const reserveCents = chargeCents ?? await fixedClipChargeCents(fastGeneration);
      const reservation = await adminClient().rpc("comfyTR_reserve_generation_for_owner", {
        owner_uuid: user.id,
        job_uuid: job.id,
        reserve_amount: reserveCents,
        allow_free: true,
      });
      if (reservation.error) {
        await adminClient().from(JOBS).update({ status: "cancelled", error_message: reservation.error.message }).eq("id", job.id);
        const ngn = fastGeneration ? FAST_CLIP_NGN : STANDARD_CLIP_NGN;
        return Response.json(
          { error: reservation.error.message.includes("INSUFFICIENT_FUNDS") ? `Insufficient balance. This clip costs ₦${ngn}. Please top up your wallet.` : reservation.error.message },
          { status: reservation.error.message.includes("INSUFFICIENT_FUNDS") ? 402 : 409 },
        );
      }
    }

    if (vast) {
      let market: Awaited<ReturnType<typeof vastMarketSnapshot>> = null;
      try {
        // Fresh delivery details are created when a worker takes the job, so a
        // long GPU start can never outlive the upload URL or callback token.
        await putRenderPayload(job.id, {
          workflow: input.workflow,
          images: preparedImages,
          audios: preparedAudios,
          cache_namespace: cacheNamespace,
          render_profile: renderProfile,
          submitted_at_ms: Date.now(),
        });
        // What the GPU market looked like as this render started waiting.
        market = await vastMarketSnapshot(renderProfile);
        // Service access: owners cannot write worker_metadata themselves.
        const { error: queueError } = await adminClient().from(JOBS).update({
          runpod_job_id: `vast:waiting:${job.id}`, status: "queued", updated_at: new Date().toISOString(),
          worker_metadata: { ...(market ? { vast_market: market } : {}), admin_fast:fastGeneration, generation_speed: fastGeneration ? "fast" : "slow" },
        }).eq("id", job.id);
        if (queueError) throw queueError;
      } catch (error) {
        await adminClient().from(JOBS).update({
          status: "failed", error_message: error instanceof Error ? error.message : "The render could not be queued.",
        }).eq("id", job.id);
        await adminClient().rpc("comfyTR_release_render_for_owner", { owner_uuid: user.id, job_uuid: job.id });
        await deleteRenderPayload(job.id).catch(() => undefined);
        throw error;
      }
      await dispatchVastJob(job.id);
      // Keep trying after responding, renewing itself until a worker takes the
      // job, so a closed tab never strands it while a GPU boots.
      after(() => dispatchUntilAssigned(job.id, user.id));
      // No running GPU means this render waits for a full cold start; the
      // studio uses this to tell the user roughly how long that takes.
      return Response.json({ jobId: job.id, status: "queued",
        ...(market ? { coldStart: market.workers_running === 0 } : {}) }, { status: 202 });
    }

    let acceptedProviderJobId = "";
    try {
      // The worker receives only this one-use target and a signed completion
      // token. It never receives a Supabase service key.
      const delivery = await prepareRenderDelivery(client, {
        id: job.id, project_id: input.projectId, clip_id: input.clipId, owner_id: user.id,
      });
      const workerInput = {
        workflow: input.workflow,
        images: preparedImages,
        audios: preparedAudios,
        cache_namespace: cacheNamespace,
        render_profile: renderProfile,
        submitted_at_ms: Date.now(),
        ...(delivery ? { delivery } : {}),
        worker_rate_usd_per_second: Number.isFinite(RUNPOD_WORKER_RATE_USD_PER_SECOND)
          ? RUNPOD_WORKER_RATE_USD_PER_SECOND : null,
      };
      const { key, endpoint } = runpod();
      const result = await runpodRequest(
        `https://api.runpod.ai/v2/${endpoint}/run`, key,
        { method: "POST", body: JSON.stringify({ input: workerInput }) },
      );
      const providerJobId = typeof result.id === "string" ? result.id : "";
      if (!providerJobId) throw new Error("RunPod did not return a job ID.");
      acceptedProviderJobId = providerJobId;
      console.info("Render accepted", JSON.stringify({
        jobId: job.id,
        provider: renderProvider(),
        providerJobId,
        workerRateUsdPerSecond: Number.isFinite(RUNPOD_WORKER_RATE_USD_PER_SECOND)
          ? RUNPOD_WORKER_RATE_USD_PER_SECOND
          : null,
      }));
      await recordAcceptedRender(() => client
        .from(JOBS)
        .update({
          runpod_job_id: providerJobId,
          status: "queued",
          updated_at: new Date().toISOString(),
        })
        .eq("id", job.id)
        .in("status", ["submitting", "queued"]));
      return Response.json(
        { jobId: job.id, runpodJobId: providerJobId, status: "queued" },
        { status: 202 },
      );
    } catch (error) {
      if (acceptedProviderJobId) {
        // Keep the active row and reservation: the provider may still be
        // working. Marking it failed would allow duplicate paid generation.
        console.error("Accepted render tracking needs recovery", JSON.stringify({
          jobId: job.id, providerJobId: acceptedProviderJobId,
        }));
        return Response.json({
          error: "Your render was accepted, but its tracking could not be saved. Do not resubmit; contact support with this job ID.",
          jobId: job.id,
        }, { status: 503 });
      }
      await client
        .from(JOBS)
        .update({
          status: "failed",
          error_message:
            error instanceof Error ? error.message : "Submission failed",
          updated_at: new Date().toISOString(),
        })
        .eq("id", job.id);
      await adminClient().rpc("comfyTR_release_render_for_owner", { owner_uuid: user.id, job_uuid: job.id });
      throw error;
    }
  } catch (error) {
    if (error instanceof Error && error.message === "AUTH_REQUIRED")
      return Response.json(
        { error: "Sign in to render clips." },
        { status: 401 },
      );
    return Response.json(
      {
        error:
          error instanceof Error
            ? error.message
            : error && typeof error === "object" && "message" in error && typeof error.message === "string"
              ? error.message
              : "Invalid render request.",
      },
      { status: error instanceof z.ZodError ? 400 : 502 },
    );
  }
}

type Artifact = {
  filename?: unknown;
  type?: unknown;
  data?: unknown;
  url?: unknown;
  volume_key?: unknown;
};

async function artifactBytes(artifact: Artifact) {
  // The worker stores final H3 videos on the attached Network Volume when
  // they are too large for a practical inline RunPod response. That is a
  // completed artifact, not a failed render; retrieve it through the same
  // signed volume client used by the normal recovery path.
  if (
    artifact.type === "runpod-volume" &&
    typeof artifact.volume_key === "string" &&
    artifact.volume_key.length > 0
  ) {
    return getVolumeObject(artifact.volume_key);
  }
  const source =
    typeof artifact.data === "string"
      ? artifact.data
      : typeof artifact.url === "string"
        ? artifact.url
        : "";
  if (!source)
    throw new Error("RunPod completed without downloadable video data.");
  if (artifact.type === "base64")
    return Uint8Array.from(
      Buffer.from(source.replace(/^data:[^;]+;base64,/, ""), "base64"),
    );
  if (!/^https:\/\//i.test(source))
    throw new Error("RunPod returned an unsupported video artifact.");
  const response = await fetch(source, { cache: "no-store" });
  if (!response.ok)
    throw new Error("The temporary RunPod video could not be downloaded.");
  return new Uint8Array(await response.arrayBuffer());
}



// Shared by a normal completed job and by direct-volume recovery, so both end
// at the same place: uploaded into the account's own storage, published, and
// settled. `runtimeMs` is 0 for a volume read, since no new GPU time was spent
// retrieving bytes that already existed -- it settles at the configured floor
// rather than the original render's true cost, which was never captured.
function extensionAndMime(filename: string) {
  const lower = filename.toLowerCase();
  const extension = lower.endsWith(".mkv")
    ? "mkv"
    : lower.endsWith(".webm")
      ? "webm"
      : lower.endsWith(".mov")
        ? "mov"
        : "mp4";
  const mime =
    extension === "mkv"
      ? "video/x-matroska"
      : extension === "webm"
        ? "video/webm"
        : extension === "mov"
          ? "video/quicktime"
          : "video/mp4";
  return { extension, mime };
}

async function ingestVideoBytes(
  client: SupabaseClient,
  job: RenderJobRow,
  bytes: Uint8Array,
  filename: string,
  runtimeMs: number,
) {
  if (!bytes.byteLength) throw new Error("The video data was empty.");
  const { extension, mime } = extensionAndMime(filename);
  const path = r2VideoPath(`${job.owner_id}/${job.project_id}/${job.clip_id}/${crypto.randomUUID()}.${extension}`);
  await uploadVideo(path, bytes, mime);
  const published = await client.rpc("comfyTR_publish_render_result", {
    job_uuid: job.id,
    object_path: path,
    original_filename: filename,
    content_type: mime,
    content_bytes: bytes.byteLength,
  });
  if (published.error) {
    await deleteVideos(client, [path]);
    throw published.error;
  }
  const settlement = await client.rpc("comfyTR_settle_render", {
    job_uuid: job.id,
    charge_amount: finalCharge(job, runtimeMs),
    execution_ms: runtimeMs,
  });
  if (settlement.error) throw settlement.error;
  await cleanupAfterVideoChange(adminClient(), String(job.owner_id), String(job.project_id), [String(job.clip_id)]);
  const signed = await publicVideoUrl(client, path);
  return Response.json({
    ...job,
    status: "completed",
    videoUrl: signed,
    videoStoragePath: path,
    asset: published.data,
  });
}

/**
 * Try to recover a render straight from the Network Volume, bypassing RunPod
 * entirely, when the chain is exactly one clip -- the common case, since a
 * multi-clip chain's segments need ffmpeg to join and only the worker has
 * that. Returns null when this path cannot handle it (no segments, more than
 * one, or the volume read itself failed), leaving the caller to fall back to
 * the worker's "fetch" job.
 */
async function recoverFromVolume(
  client: SupabaseClient,
  job: RenderJobRow,
  cacheNamespace: string,
) {
  try {
    const segments = await listChainSegments(cacheNamespace);
    if (segments.length !== 1) return null;
    const bytes = await getVolumeObject(segments[0]);
    return await ingestVideoBytes(client, job, bytes, segments[0].split("/").pop()!, 0);
  } catch {
    return null;
  }
}

async function handleGet(request: Request) {
  try {
    const { client, user } = await authenticatedClient(request);
    const jobId = new URL(request.url).searchParams.get("jobId");
    if (!jobId || !z.uuid().safeParse(jobId).success)
      return Response.json(
        { error: "A valid jobId is required." },
        { status: 400 },
      );
    const { data: job, error } = await client
      .from(JOBS)
      .select("*")
      .eq("id", jobId)
      .eq("owner_id", user.id)
      .single();
    if (error || !job)
      return Response.json({ error: "Render job not found." }, { status: 404 });
    if (typeof job.runpod_job_id === "string" && job.runpod_job_id.startsWith("vast:")) {
      const waiting = /^vast:(waiting|dispatching):/.test(job.runpod_job_id);
      if (waiting && job.status === "queued") {
        await dispatchVastJob(String(job.id));
        const { data: refreshed, error: refreshError } = await client.from(JOBS).select("*").eq("id", job.id).eq("owner_id", user.id).single();
        if (refreshError) throw refreshError;
        if (refreshed) Object.assign(job, refreshed);
        if (/^vast:(waiting|dispatching):/.test(String(job.runpod_job_id))) {
          const metadata = job.worker_metadata;
          job.progress = metadata?.dispatch_outcome === "waiting_for_turn" && Number(metadata.vast_queue_position) > 1
            ? { stage: "handoff", started_at: job.created_at, updated_at: metadata.vast_wait_at ?? job.updated_at,
              queue_after_setup: metadata.vast_wait_after_setup === true, queue_overrun: metadata.vast_wait_overrun === true, queue_ahead: metadata.vast_queue_position - 1, queue_wait_seconds: metadata.vast_wait_seconds }
            : job.shared_admitted_at && !job.gpu_rental_id && !metadata?.startup_progress
              ? {stage:"handoff",handoff_status:"no_gpu",queue_ahead:0,started_at:job.created_at,updated_at:job.updated_at}
              : metadata?.startup_progress ?? null;
        }
      }
      if(job.gpu_rental_id && ["completed","cancelled","failed"].includes(job.status)){
        const tick=await adminClient().rpc("comfyTR_tick_rental",{rental_uuid:job.gpu_rental_id});
        if(tick.error)throw tick.error;
        const receipt=await client.from(JOBS).select("rental_charge_cents").eq("id",job.id).eq("owner_id",user.id).single();
        if(receipt.data)job.rental_charge_cents=receipt.data.rental_charge_cents;
      }
      if (await failStalledVastJob(job)) {
        // Completion can win the settlement race; return the persisted result.
        const { data: latest, error: latestError } = await client.from(JOBS).select("*").eq("id", job.id).eq("owner_id", user.id).single();
        if (latestError) throw latestError;
        return Response.json(latest);
      }
      if (job.status === "completed") {
        try { await applyClipNarration(user.id, job.project_id, job.clip_id); await applyDefaultSubtitles(user.id, job.clip_id); }
        catch { return Response.json({ error: "Your video is saved. Its audio and subtitles are still being applied; retrying will reuse the saved video and audio." }, { status: 503 }); }
        const runtimeMs = Math.max(0, Number(job.runtime_ms ?? 0));
        const settlement = await client.rpc("comfyTR_settle_render", {
          job_uuid: job.id, charge_amount: finalCharge(job, runtimeMs), execution_ms: runtimeMs,
        });
        if (settlement.error) throw settlement.error;
      } else if (job.status === "failed" || job.status === "cancelled") {
        const refund = await client.rpc("comfyTR_release_render", { job_uuid: job.id });
        if (refund.error) throw refund.error;
      } else if (!/^vast:(waiting|dispatching):/.test(String(job.runpod_job_id)) && Date.now() - Date.parse(job.worker_metadata?.vast_assigned_at ?? job.updated_at) > 2 * 60 * 60 * 1000) {
        const message = "The Vast worker did not report a result in time. Your reserved credit has been released.";
        await adminClient().from(JOBS).update({ status: "failed", error_message: message, updated_at: new Date().toISOString() }).eq("id", job.id);
        await client.rpc("comfyTR_release_render", { job_uuid: job.id });
        return Response.json({ ...job, status: "failed", error_message: message });
      }
      return Response.json(job);
    }
    if (["completed", "failed", "cancelled"].includes(job.status))
      return Response.json(job);
    if (!job.runpod_job_id) return Response.json(job);

    const { key, endpoint } = runpod();
    let result: Record<string, unknown>;
    try {
      result = await runpodRequest(
        `https://api.runpod.ai/v2/${endpoint}/status/${encodeURIComponent(job.runpod_job_id)}`,
        key,
      );
    } catch (statusError) {
      // A finished job's own /status result is only kept for a limited window
      // (observed ~30 minutes) -- past that this 404s even though the job
      // genuinely completed. The video survives on the Network Volume as an
      // ordinary side effect of the Extender's disk cache, independent of that
      // window, so recover it there instead of treating this render as lost.
      if (statusError instanceof RunpodRequestError && statusError.status === 404 && job.cache_namespace) {
        // Try a direct read from the volume first: no RunPod job, no GPU
        // billing, no cold start. It only handles a single-clip chain, since
        // joining multiple segments needs ffmpeg, which this server does not
        // have.
        const direct = await recoverFromVolume(
          client,
          job as RenderJobRow,
          String(job.cache_namespace),
        );
        if (direct) return direct;
        // Otherwise ask the worker to do it, which can join multiple segments.
        // Swap in a fresh runpod_job_id and let the normal poll loop pick it
        // up; if the volume copy is also gone, that job fails fast on its own
        // and falls through to the ordinary failure path below.
        try {
          const fetchJob = await runpodRequest(
            `https://api.runpod.ai/v2/${endpoint}/run`,
            key,
            {
              method: "POST",
              body: JSON.stringify({
                input: {
                  fetch: { cache_namespace: job.cache_namespace },
                  delivery: await prepareRenderDelivery(client, job as RenderJobRow),
                },
              }),
            },
          );
          const recoveryId = typeof fetchJob.id === "string" ? fetchJob.id : "";
          if (recoveryId) {
            await client
              .from(JOBS)
              .update({ runpod_job_id: recoveryId, updated_at: new Date().toISOString() })
              .eq("id", job.id);
            return Response.json({ ...job, runpod_job_id: recoveryId, status: "queued" });
          }
        } catch {
          // Recovery submission itself failed; fall through to the ordinary
          // failure path with the original expiry error below.
        }
      }
      throw statusError;
    }
    const remote = String(result.status ?? "").toUpperCase();
    if (remote === "IN_QUEUE" || remote === "IN_PROGRESS") {
      const status = remote === "IN_QUEUE" ? "queued" : "running";
      const { data: updated, error: updateError } = await client
        .from(JOBS)
        .update({ status, updated_at: new Date().toISOString() })
        .eq("id", job.id)
        .in("status", ["submitting", "queued", "running"])
        .is("completed_at", null)
        .select("*")
        .maybeSingle();
      if (updateError) throw updateError;
      if (updated) return Response.json(updated);
      // The worker callback may have completed the render while this status
      // request was in flight. Return that terminal row instead of reviving it.
      const { data: latest, error: latestError } = await client
        .from(JOBS)
        .select("*")
        .eq("id", job.id)
        .single();
      if (latestError) throw latestError;
      return Response.json(latest);
    }
    const reportedRuntime = Number(result.executionTime ?? result.execution_time);
    const output = result.output as { videos?: Artifact[]; worker_metadata?: unknown } | undefined;
    const workerMetadata =
      output?.worker_metadata && typeof output.worker_metadata === "object"
        ? output.worker_metadata as Record<string, unknown>
        : null;
    const gpuModel = typeof workerMetadata?.gpu_model === "string"
      ? workerMetadata.gpu_model
      : null;
    if (workerMetadata) {
      const telemetryUpdate = await client
        .from(JOBS)
        .update({ gpu_model: gpuModel, worker_metadata: workerMetadata })
        .eq("id", job.id);
      if (telemetryUpdate.error)
        console.error("Could not save RunPod worker telemetry", telemetryUpdate.error);
    }
    const rate = configuredRate(process.env.RUNPOD_GPU_RATE_CENTS_PER_HOUR);
    await recordUsage({ id: job.id, external_id: job.id, owner_id: job.owner_id,
      project_id: job.project_id, provider: 'runpod', action: 'render',
      status: remote === 'COMPLETED' ? 'completed' : 'failed',
      created_at: job.created_at, completed_at: new Date().toISOString(),
      runtime_ms: Number.isFinite(reportedRuntime) && reportedRuntime >= 0 ? reportedRuntime : null,
      estimated_cost_cents: rate !== null && Number.isFinite(reportedRuntime) && reportedRuntime >= 0 ? reportedRuntime / 3_600_000 * rate : null,
      rate_snapshot: { cents_per_hour: rate, excludes_idle_and_storage: true },
    });
    if (remote !== "COMPLETED") {
      const rawError = typeof result.error === "string" ? result.error : undefined;
      const message = renderFailureMessage(rawError, remote);
      console.error("RunPod render failed", JSON.stringify({
        jobId: job.id,
        runpodJobId: job.runpod_job_id,
        status: remote || "unknown",
        error: rawError ?? null,
      }));
      await client
        .from(JOBS)
        .update({
          status: "failed",
          error_message: message,
          updated_at: new Date().toISOString(),
        })
        .eq("id", job.id);
      await client.rpc("comfyTR_release_render", { job_uuid: job.id });
      return Response.json({
        ...job,
        status: "failed",
        error_message: message,
      });
    }

    try {
      const artifact = output?.videos?.[0];
      if (!artifact)
        throw new Error("RunPod completed without an MP4/MKV video.");
      const filename =
        typeof artifact.filename === "string" ? artifact.filename : "clip.mp4";
      const bytes = await artifactBytes(artifact);
      const runtimeMs = Math.max(0, Number(result.executionTime ?? result.execution_time ?? 0));
      return await ingestVideoBytes(client, job as RenderJobRow, bytes, filename, runtimeMs);
    } catch (ingestionError) {
      // Some older workers finish the render and write its segment to the
      // Network Volume, but return no downloadable artifact in the completed
      // RunPod response. Recover that completed work before declaring it lost.
      if (job.cache_namespace) {
        const direct = await recoverFromVolume(
          client,
          job as RenderJobRow,
          String(job.cache_namespace),
        );
        if (direct) return direct;
        try {
          const fetchJob = await runpodRequest(
            `https://api.runpod.ai/v2/${endpoint}/run`,
            key,
            {
              method: "POST",
              body: JSON.stringify({
                input: {
                  fetch: { cache_namespace: job.cache_namespace },
                  delivery: await prepareRenderDelivery(client, job as RenderJobRow),
                },
              }),
            },
          );
          const recoveryId = typeof fetchJob.id === "string" ? fetchJob.id : "";
          if (recoveryId) {
            await client
              .from(JOBS)
              .update({
                runpod_job_id: recoveryId,
                status: "queued",
                error_message: null,
                updated_at: new Date().toISOString(),
              })
              .eq("id", job.id);
            return Response.json({
              ...job,
              runpod_job_id: recoveryId,
              status: "queued",
              error_message: null,
            });
          }
        } catch (recoveryError) {
          console.error("Completed render volume recovery could not start", {
            jobId: job.id,
            error: recoveryError instanceof Error ? recoveryError.message : recoveryError,
          });
        }
      }
      const message =
        ingestionError instanceof Error
          ? ingestionError.message
          : "The completed video could not be stored.";
      await client
        .from(JOBS)
        .update({
          status: "failed",
          error_message: message,
          updated_at: new Date().toISOString(),
        })
        .eq("id", job.id);
      await client.rpc("comfyTR_release_render", { job_uuid: job.id });
      throw ingestionError;
    }
  } catch (error) {
    if (error instanceof Error && error.message === "AUTH_REQUIRED")
      return Response.json(
        { error: "Sign in to view renders." },
        { status: 401 },
      );
    return Response.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Render status could not be read.",
      },
      { status: 502 },
    );
  }
}

export async function POST(request: Request) {
  return logRouteCall("render", "submit", request, handlePost,
    (b) => ({ projectId: b.projectId, clipId: b.clipId }));
}

export async function GET(request: Request) {
  return logRouteCall("render", "status_poll", request, handleGet,
    (_b, r) => ({ jobId: new URL(r.url).searchParams.get("jobId") }), { onlyFailures: true });
}
