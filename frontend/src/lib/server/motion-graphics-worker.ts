import "server-only";
import { allocateMotionWorker, motionRentalBody, MotionRentalRejected, type MotionInstance, type MotionLease } from "../motion-worker-allocation.ts";
import { authenticatedMotionWorker, motionInstanceApiKey } from "../motion-worker-auth.ts";
import { randomUUID } from "node:crypto";
import { zipFiles, type ZipFile, type MotionCreativePlan, type SceneImage, type SceneVideo, type BackgroundAudio } from "./motion-graphics.ts";
import { adminClient } from "./admin.ts";
import { r2MediaPath, signedVideoUpload, uploadMedia } from "./video-storage.ts";
import sharp from "sharp";

const VAST_API = "https://console.vast.ai/api/v0";

function vastApiKey() {
  const key = process.env.VASTAI_API_KEY?.trim();
  if (!key) throw new Error("Vast is not configured on this deployment.");
  return key;
}

function motionEndpointId() {
  const raw = process.env.VAST_MOTION_ENDPOINT_ID;
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw new Error("VAST_MOTION_ENDPOINT_ID is not configured.");
  return id;
}

async function vastJson(url: string, body?: unknown, method?: string, timeoutMs = 15_000): Promise<Record<string, unknown>> {
  const m = method ?? (body === undefined ? "GET" : "POST");
  const response = await fetch(url, {
    method: m,
    headers: { Authorization: `Bearer ${vastApiKey()}`, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    const detail = typeof data.error === "string" ? data.error : typeof data.msg === "string" ? data.msg : "";
    throw new Error(`Vast API ${response.status}${detail ? `: ${detail}` : ""}`);
  }
  return data;
}

const MOTION_LABEL_PREFIX = "clipweave-motion:";
const MOTION_MAX_DPH = 0.15;
const MOTION_BOOT_TIMEOUT_MS = 180_000;

async function resolveMotionWorker(): Promise<{ url: string; key: string }> {
  const endpointId = motionEndpointId();
  const data = await vastJson(`${VAST_API}/endptjobs/${endpointId}/`);
  const endpoint = data.result as Record<string, unknown> | undefined;
  const endpointKey = endpoint?.api_key;
  if (typeof endpointKey !== "string" || !endpointKey)
    throw new Error("Vast motion render endpoint credentials are unavailable.");

  const label = `${MOTION_LABEL_PREFIX}${endpointId}`;
  const credentials = new Map<string, string>();
  const url = await allocateMotionWorker({
    claim: () => claimMotionLease(endpointId), list: listMotionInstances,
    healthy: async instance => {
      const worker = await authenticatedMotionWorker(instance, endpointKey);
      if (!worker) return false;
      credentials.set(worker.url, worker.key);
      return true;
    },
    rent: () => rentMotionWorker(label, endpointKey),
    destroy: async id => {
      const result = await vastJson(`${VAST_API}/instances/${id}/`, undefined, "DELETE");
      if (result.success !== true) throw new Error("Vast did not confirm instance deletion.");
    },
    now: Date.now, sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
  }, label, MOTION_BOOT_TIMEOUT_MS);
  const key = credentials.get(url);
  if (!key) throw new Error("The motion worker did not pass authenticated readiness.");
  return { url, key };
}

async function claimMotionLease(endpoint: number): Promise<MotionLease | null> {
  const db = adminClient(), token = randomUUID();
  const result = await db.rpc("comfyTR_claim_motion_worker", {endpoint, token});
  if (result.error) throw result.error;
  if (!result.data) return null;
  return {
    instance_id: result.data.instance_id, rental_pending: result.data.rental_pending,
    save: async (instanceId, pending) => {
      const update = await db.from("comfyTR_motion_worker_leases")
        .update({instance_id: instanceId, rental_pending: pending})
        .eq("endpoint_id", endpoint).eq("lease_token", token).gt("lease_until",new Date().toISOString())
        .select("endpoint_id").maybeSingle();
      if (update.error || !update.data) throw new Error("Motion worker allocation lease lost.");
    },
    release: async () => {
      const update = await db.from("comfyTR_motion_worker_leases")
        .update({lease_token:null, lease_until:new Date(0).toISOString()})
        .eq("endpoint_id",endpoint).eq("lease_token",token);
      if (update.error) throw update.error;
    },
  };
}

async function listMotionInstances(): Promise<MotionInstance[]> {
  const rows: MotionInstance[] = [], seen = new Set<string>();
  let after: string | null = null;
  for (let page=0; page<100; page++) {
    const url = new URL("https://console.vast.ai/api/v1/instances/");
    url.searchParams.set("limit", "100");
    if (after) url.searchParams.set("after_token", after);
    const data = await vastJson(url.toString());
    if (!Array.isArray(data.instances)) throw new Error("Vast instance inventory is unavailable.");
    for (const w of data.instances as Record<string, unknown>[]) {
      const ports = (w.ports ?? {}) as Record<string, Array<{HostPort?: string}>>;
      const port = Number(ports["8000/tcp"]?.[0]?.HostPort), ip = String(w.public_ipaddr ?? "");
      if (!Number.isSafeInteger(Number(w.id)) || Number(w.id)<=0) throw new Error("Invalid Vast instance inventory.");
      rows.push({id:Number(w.id), label:String(w.label ?? ""), status:String(w.actual_status ?? ""),
        apiKey: motionInstanceApiKey(w.extra_env),
        url: /^\d{1,3}(\.\d{1,3}){3}$/.test(ip) && port>0 && port<=65535 ? `http://${ip}:${port}` : null});
    }
    if (data.next_token === null || (data.next_token === undefined && data.instances.length < 100)) return rows;
    if (data.next_token === undefined) throw new Error("Vast inventory pagination is incomplete.");
    if (typeof data.next_token !== "string" || seen.has(data.next_token)) throw new Error("Invalid Vast pagination.");
    after = data.next_token; seen.add(after);
  }
  throw new Error("Vast instance inventory exceeded its page limit.");
}

async function findMotionWorker(label: string, endpointKey: string, savedUrl?: string | null) {
  for (const instance of await listMotionInstances()) {
    if (instance.label !== label || instance.status !== "running" || (savedUrl && instance.url !== savedUrl)) continue;
    const ready = await authenticatedMotionWorker(instance, endpointKey);
    if (ready) return ready;
  }
  return null;
}

async function rentMotionWorker(label: string, endpointKey: string): Promise<number> {
  const query = JSON.stringify({
    num_gpus: { eq: 1 }, cpu_cores: { gte: 4 }, cpu_ram: { gte: 4096 },
    disk_space: { gte: 5 }, dph_total: { lte: MOTION_MAX_DPH },
    verified: { eq: true }, inet_down: { gte: 100 }, direct_port_count: { gte: 1 },
    rentable: {eq:true}, rented: {eq:false}, allocated_storage: 5, type: "on-demand",
    order: [["dph_total", "asc"]], limit: 15,
  });
  let offers: Record<string, unknown>;
  try { offers = await vastJson(`${VAST_API}/bundles/?q=${encodeURIComponent(query)}`); }
  catch { throw new MotionRentalRejected("Could not search Vast offers. No rental was requested."); }
  const list = (offers.offers ?? []) as Array<Record<string, unknown>>;
  if (!list.length) throw new MotionRentalRejected("No GPU machines available for motion render. Try again shortly.");

  const body = JSON.stringify(motionRentalBody(label, endpointKey));

  for (const offer of list.filter(offer => Number(offer.dph_total) <= MOTION_MAX_DPH)) {
      const r = await fetch(`${VAST_API}/asks/${offer.id}/`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${vastApiKey()}`, "Content-Type": "application/json" },
        body, cache: "no-store", signal: AbortSignal.timeout(15_000),
      });
      const result = await r.json().catch(() => ({})) as Record<string, unknown>;
      const instance = Number(result.new_contract);
      if (r.ok && Number.isSafeInteger(instance) && instance>0) return instance;
      if (r.status < 500 && result.success === false && !result.new_contract) continue;
      if (r.status >= 500 || r.ok) throw new Error("The motion rental outcome is uncertain; reconcile before retrying.");
  }
  throw new MotionRentalRejected("Could not rent a GPU for motion render — all offers expired. Try again.");
}

export type GeneratedSourceFile = { path: string; content: string };
export async function submitMotionRender(input: {
  owner: string; projectId: string; revision: number; repairAttempt: number;
  files: GeneratedSourceFile[]; narrationPath: string | null; references: Array<{ id: string; storagePath: string }>;
  sceneImages?: SceneImage[];
  sceneVideos?: SceneVideo[];
  instruction: string;
  words: Array<{ text: string; start: number; end: number }>; plan: MotionCreativePlan;
  backgroundAudioEnabled?: boolean; backgroundAudio?: BackgroundAudio;
}) {
  const { downloadMediaBounded } = await import("./video-storage.ts");
  const zipFilesToStore: ZipFile[] = input.files.map(file => ({ path: file.path, bytes: Buffer.from(file.content, "utf8") }));
  if (input.narrationPath) {
    const narration = await downloadMediaBounded(input.narrationPath, 25 * 1024 * 1024);
    zipFilesToStore.push({ path: "public/assets/narration.m4a", bytes: narration });
  }
  for (const reference of input.references) {
    const original = await downloadMediaBounded(reference.storagePath, 20 * 1024 * 1024);
    const bytes = await sharp(original, { failOn: "none" }).resize({ width: 900, height: 900, fit: "inside", withoutEnlargement: true }).webp({ quality: 78, effort: 4 }).toBuffer();
    if (bytes.byteLength > 2 * 1024 * 1024) throw new Error("A project reference could not be reduced to the render asset limit.");
    zipFilesToStore.push({ path: `public/assets/ref-${reference.id}.webp`, bytes });
  }
  for (const sceneImg of input.sceneImages ?? []) {
    const original = await downloadMediaBounded(sceneImg.storagePath, 20 * 1024 * 1024);
    zipFilesToStore.push({ path: `public/assets/scene-${sceneImg.sceneIndex}.webp`, bytes: original });
  }
  for (const sceneVid of input.sceneVideos ?? []) {
    const original = await downloadMediaBounded(sceneVid.storagePath, 50 * 1024 * 1024);
    zipFilesToStore.push({ path: `public/assets/scene-video-${sceneVid.sceneIndex}.mp4`, bytes: original });
  }
  if (input.backgroundAudio) {
    const musicBytes = await downloadMediaBounded(input.backgroundAudio.musicPath, 25 * 1024 * 1024);
    zipFilesToStore.push({ path: "public/assets/background-music.mp3", bytes: musicBytes });
    for (const sfx of input.backgroundAudio.sfxPaths) {
      const sfxBytes = await downloadMediaBounded(sfx.path, 5 * 1024 * 1024);
      zipFilesToStore.push({ path: `public/assets/sfx-${sfx.sceneIndex}.mp3`, bytes: sfxBytes });
    }
  }
  const { bytes: archive, sha256 } = zipFiles(zipFilesToStore);
  if (archive.byteLength > 200 * 1024 * 1024) throw new Error("The narration, reference, and scene assets exceed the render archive limit.");
  const versionId = randomUUID();
  const prefix = `videos/${input.owner}/${input.projectId}/motion-graphics/v${input.revision}-${versionId}`;
  const sourcePath = r2MediaPath(`${prefix}/source.zip`);
  const finalOutputPath = r2MediaPath(`${prefix}/render.mp4`);
  const outputUploadUrl = await signedVideoUpload(`${prefix}/render.mp4`);
  await uploadMedia(sourcePath, archive, "application/zip");
  const db = adminClient();
  const renderContext = {
    source_files: input.files,
    narrationPath: input.narrationPath,
    references: input.references,
    sceneImages: input.sceneImages,
    sceneVideos: input.sceneVideos,
    words: input.words,
    plan: input.plan,
    backgroundAudioEnabled: input.backgroundAudioEnabled,
    backgroundAudio: input.backgroundAudio,
  };
  const inserted = await db.from("comfyTR_motion_graphics_versions").insert({
    id: versionId, project_id: input.projectId, owner_id: input.owner, revision: input.revision,
    instruction: input.instruction, repair_attempt: input.repairAttempt, source_files: input.files, source_path: sourcePath,
    source_sha256: sha256, status: "queued", progress: 0, output_path: finalOutputPath, render_context: renderContext,
  }).select("id").single();
  if (inserted.error) throw new Error(`Version insert failed: ${inserted.error.message}`);

  let workerUrl: string, workerKey: string;
  try {
    const resolved = await resolveMotionWorker();
    workerUrl = resolved.url;
    workerKey = resolved.key;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Motion render worker is not available.";
    await db.from("comfyTR_motion_graphics_versions").update({ status: "failed", error: message }).eq("id", inserted.data.id);
    throw new Error(message);
  }

  const words = await db.from("comfyTR_motion_graphics_projects").select("narration_manifest")
    .eq("project_id", input.projectId).eq("owner_id", input.owner).single();
  if (words.error) throw new Error(`Narration manifest query failed: ${words.error.message}`);
  const manifest = words.data.narration_manifest as { duration: number };
  const sourceBase64 = Buffer.from(archive).toString("base64");
  const response = await fetch(`${workerUrl}/v1/jobs`, { method: "POST", cache: "no-store",
    headers: { Authorization: `Bearer ${workerKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ owner_id: input.owner, project_id: input.projectId, version_id: versionId, revision: input.revision,
      source_zip_base64: sourceBase64, source_sha256: sha256, duration_in_frames: Math.min(9000, Math.max(1, Math.ceil(manifest.duration * 30))),
      fps: 30, width: 1080, height: 1920, reference_urls: [],
      output_upload_url: outputUploadUrl,
      render_props: { words: input.words, scenes: input.plan.scenes, narrationFile: input.narrationPath ? "assets/narration.m4a" : null,
        backgroundAudioEnabled: input.backgroundAudioEnabled ?? true,
        references: input.references.map(ref => ({ id: ref.id, file: `assets/ref-${ref.id}.webp`, assetPath: `assets/ref-${ref.id}.webp` })) } }), signal: AbortSignal.timeout(180_000) });
  const result = await response.json().catch(() => ({})) as { job_id?: string };
  if (!response.ok || !result.job_id) {
    const failure = `Motion worker rejected revision ${input.revision} (HTTP ${response.status}).`;
    await db.from("comfyTR_motion_graphics_versions").update({ status: "failed", error: failure }).eq("id", inserted.data.id);
    throw new Error(failure);
  }
  await db.from("comfyTR_motion_graphics_versions").update({ worker_job_id: result.job_id, worker_url: workerUrl }).eq("id", inserted.data.id);
  await db.from("comfyTR_motion_graphics_projects").update({ current_revision: input.revision, updated_at: new Date().toISOString() })
    .eq("project_id", input.projectId).eq("owner_id", input.owner);
  return { id: inserted.data.id, revision: input.revision, jobId: result.job_id, sourcePath };
}

export async function destroyIdleMotionWorkers() {
  try {
    const db = adminClient();
    const { count } = await db.from("comfyTR_motion_graphics_versions")
      .select("id", { count: "exact", head: true })
      .in("status", ["queued", "rendering"]);
    if (count && count > 0) return;
    const endpointId = motionEndpointId();
    const label = `${MOTION_LABEL_PREFIX}${endpointId}`;
    const instances = await listMotionInstances();
    for (const instance of instances) {
      if (instance.label !== label || instance.status !== "running") continue;
      await vastJson(`${VAST_API}/instances/${instance.id}/`, undefined, "DELETE").catch(() => {});
    }
  } catch {}
}

export async function pollWorker(jobId: string, savedWorkerUrl?: string | null) {
  // Poll only an owned, authenticated existing worker; never rent a replacement for an old job.
  const endpointId = motionEndpointId();
  const data = await vastJson(`${VAST_API}/endptjobs/${endpointId}/`);
  const endpointKey = (data.result as Record<string, unknown> | undefined)?.api_key;
  if (typeof endpointKey !== "string" || !endpointKey) throw new Error("Vast motion endpoint credentials unavailable.");
  const existing = await findMotionWorker(`${MOTION_LABEL_PREFIX}${endpointId}`, endpointKey, savedWorkerUrl);
  if (!existing) throw new Error("The motion render worker is unavailable or failed authenticated readiness.");
  const { url, key } = existing;
  const response = await fetch(`${url}/v1/jobs/${encodeURIComponent(jobId)}`, { cache: "no-store",
    headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error("Could not check the motion render worker status.");
  return await response.json() as { status: string; progress: number; error?: string | null };
}
export const motionRequestId = () => randomUUID();
