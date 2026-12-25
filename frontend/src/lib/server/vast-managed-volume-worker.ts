import { affordableVastStorage } from "../vast-volume-price-policy.ts";
import { debugLog } from "./debug-log.ts";
import "server-only";
import { managedRenderWorkerImage } from "../managed-render-image.ts";
import { logVastWorkerEvent } from "./vast-worker-events.ts";
import { adminClient } from "./admin.ts";
import { readVastOwnedInstances, readVastOwnedVolumes } from "./vast-model-volumes.ts";
import { vastModelVolumeSize, vastTemporaryDiskGb, isRuntimeVolume, vastStoragePrepare, vastStoragePrepares,
  VAST_RUNTIME_VOLUME_GB, type VastModelVolume } from "../vast-model-volume-policy.ts";
import { ClipweaveWorkerRequestError, clipweaveWorkerRequest } from "../clipweave-worker-client.ts";
import { vastHttpRequestError, annotateVastTransportError, safeVastOperationError, vastManagedFundingError } from "../vast-operation-error.ts";
import { signedManagedWorkerSource } from "./video-storage.ts";
import { MANAGED_VAST_HANDLER_SOURCE } from "./managed-vast-handler-source.ts";
import { quarantinedVastWorkerIds, runtimeRecoveryBudget } from "./vast-worker-recovery.ts";
import { failedVastContainerCreation } from "../vast-startup-policy.ts";

type Row = Record<string, unknown>;
export type ManagedVastConfig = { profile: "standard" | "enhanced"; endpointId: number; endpointName: string; workerLabelPrefix: string; activeMaxWorkers: number };
export type ManagedVastChoice = { startupMedianMs?: number | null; offer: Row; volume: VastModelVolume | null; temporaryDiskGb?: number; templateHash: string; groupId: number; searchQuery?: Row };
const API = "https://console.vast.ai/api/v0/";
const TABLE = "comfyTR_vast_startup_watchdog";
const shellQuote = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;

async function request(path: string, method = "GET", body?: unknown) {
  const key = process.env.VASTAI_API_KEY;
  if (!key) throw new Error("Vast is not configured.");
  let response: Response;
  try { response = await fetch(API + path, { method, headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), cache: "no-store", signal: AbortSignal.timeout(15000) }); }
  catch (error) { throw annotateVastTransportError(error, API + path, method); }
  const data = await response.json().catch(() => ({})) as Row;
  if (!response.ok) throw vastHttpRequestError(API + path, method, response.status, response.headers.get("retry-after"), data);
  if (data.success === false && !(path.startsWith("asks/") && Number.isSafeInteger(Number(data.new_contract)) && Number(data.new_contract) > 0))
    throw new Error("Vast rejected managed worker allocation.");
  return data;
}

// Template env values are data, never evaluated as a shell command. Preserve
// quoted values and ports, but remove legacy mount pseudo-env: volume_info is
// the authoritative, atomic attachment supplied on the creation request.
export function managedTemplateEnvironment(source: unknown): Record<string, string> {
  if (source && typeof source === "object" && !Array.isArray(source)) {
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(source)) {
      if (key.startsWith("-v ")) continue;
      if (typeof value !== "string") throw new Error("Invalid worker template environment.");
      result[key] = value;
    }
    return result;
  }
  if (typeof source !== "string") throw new Error("Worker template environment is unavailable.");
  const tokens: string[] = []; let token = "", quote = "", started = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === "\\" && quote !== "'") { if (++i >= source.length) throw new Error("Invalid worker template quoting."); token += source[i]; started = true; }
    else if (c === quote) quote = "";
    else if (!quote && (c === "'" || c === '"')) { quote = c; started = true; }
    else if (!quote && /\s/.test(c)) { if (started) { tokens.push(token); token = ""; started = false; } }
    else { token += c; started = true; }
  }
  if (quote) throw new Error("Invalid worker template quoting.");
  if (started) tokens.push(token);
  const env: Record<string, string> = {};
  for (let i = 0; i < tokens.length; i += 2) {
    const flag = tokens[i], value = tokens[i + 1];
    if (value === undefined) throw new Error("Incomplete worker template environment.");
    if (flag === "-v") { if (!/^V\.\d+:\/data$/.test(value)) throw new Error("Unmanaged worker volume configuration."); continue; }
    if (flag === "-e") {
      const split = value.indexOf("=");
      if (split < 1 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(value.slice(0, split))) throw new Error("Invalid worker environment name.");
      env[value.slice(0, split)] = value.slice(split + 1);
    } else if (flag === "-p" && /^[0-9:]+(?:\/(?:tcp|udp))?$/.test(value)) env[`-p ${value}`] = "1";
    else throw new Error("Unsupported worker template environment option.");
  }
  return env;
}

export function managedVolumeAttachment(worker: Row, volumes: Row[], config: ManagedVastConfig) {
  const id = Number(worker.id), machine = Number(worker.machine_id);
  if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(machine) || machine <= 0) return null;
  const matches = volumes.filter(v => Number(v.machine_id) === machine &&
    (v.label ?? v.name) === `clipweave_h3_models_${config.profile}_m${machine}` &&
    Number(v.disk_space ?? v.size) >= vastModelVolumeSize(config.profile) &&
    ["created", "running", "active", "online", "ready", "in-use"].includes(String(v.status ?? "").toLowerCase()) &&
    Array.isArray(v.instances) && v.instances.some((x: unknown) => Number(x) === id));
  return matches.length === 1 ? matches[0] : null;
}

export function managedTemporaryStorage(worker: Row, config: ManagedVastConfig) {
  const prefix = config.workerLabelPrefix + "managed-temporary:";
  const suffix = String(worker.label ?? "").startsWith(prefix) ? String(worker.label).slice(prefix.length) : "";
  // ":rv<id>" marks a 12 GB software volume; models still use this temporary disk.
  const match = suffix.match(/^(\d+):[a-f0-9]{8}(?::rv\d+)?(?::fast)?$/);
  const requested = Number(match?.[1]), actual = Number(worker.disk_space);
  return !!match && requested >= vastTemporaryDiskGb(config.profile) && Number.isFinite(actual) && actual >= requested;
}

/** Provider-side Docker rejection before a container exists; never infer this from a render error. */
export function managedDockerLaunchFailure(worker: Row) {
  return (["loading", "created", "exited"].includes(String(worker.actual_status)) &&
    /docker:\s*(?:invalid hostPort:\s*-1\b|invalid port specification)/i.test(String(worker.status_msg ?? ""))) ||
    // The host could not create the container at all, e.g. "unresolvable CDI devices" when its
    // GPU dropped out (machine 67877, 2026-12-18). It never starts, so it must be replaced.
    failedVastContainerCreation(String(worker.actual_status), String(worker.status_msg ?? ""));
}

/**
 * Hourly cents for confirming a rental's start. Vast prices repeat (0.97035555…), and
 * rounding them up made the database reject the rate as above the quote, so the
 * start time was never saved: account GPUs were never charged and were released
 * after every clip (2026-12-18). Rounding down keeps the rate at or below the quote.
 */
export function confirmedRateCents(dollarsPerHour: unknown) {
  return Math.floor(Number(dollarsPerHour) * 100 * 1e8) / 1e8;
}

/** Machines whose GPU failed to launch within the hour; a new rental must not pick them again. */
export async function recentLaunchFailureMachines(profile: string) {
  const { data, error } = await adminClient().from(TABLE).select("state").eq("profile", profile).maybeSingle();
  if (error) throw error;
  const failures = Array.isArray(data?.state?.managedLaunchFailures) ? data.state.managedLaunchFailures as Row[] : [];
  const machines = failures.filter(item => Number(item.at) > Date.now() - LAUNCH_RECOVERY_WINDOW_MS)
    .map(item => Number(item.machineId)).filter(id => Number.isSafeInteger(id) && id > 0);
  return new Set<number>([...machines, ...(await runtimeRecoveryBudget(profile as never)).blockedMachines]);
}
const LAUNCH_RECOVERY_WINDOW_MS = 60 * 60_000;
const MAX_LAUNCH_RECOVERIES = 3;

export async function routeManagedVolumeWorker(config: ManagedVastConfig, demand: number,
  choose: (inventory: Row[], excludedMachines?: ReadonlySet<number>) => Promise<ManagedVastChoice | undefined>, runtime: {
    handlerSource?: () => Promise<{ url: string; sha256: string }>;
    healthRequest?: typeof clipweaveWorkerRequest;
    /** The H3 model a newly rented worker downloads first; the other one comes on demand. */
    jobMode?: "ref2va" | "fl2va";
    fast?: boolean;
    rentalId?: string;
    existingOnly?:boolean;
  } = {}) {
  const prefix = config.workerLabelPrefix + "managed-volume:";
  const temporaryPrefix = config.workerLabelPrefix + "managed-temporary:";
  const isManaged = (worker: Row) => String(worker.label ?? "").startsWith(prefix) || String(worker.label ?? "").startsWith(temporaryPrefix);
  const managed = (worker: Row) => isManaged(worker) && String(worker.label).endsWith(":fast") === Boolean(runtime.fast);
  const allocationKey = runtime.rentalId ? "rental:" + runtime.rentalId : runtime.fast ? "fastManagedAllocation" : "managedAllocation";
  const inventory = await readVastOwnedInstances();
  const workers = inventory.filter(managed);
  const quarantined = await quarantinedVastWorkerIds(config.profile);
  const volumes = workers.some(worker => String(worker.label ?? "").startsWith(prefix))
    ? await readVastOwnedVolumes().catch(() => []) : [];
  let diagnostic = "provider_not_ready";
  for (const worker of workers.filter(w => w.actual_status === "running" && w.intended_status !== "stopped")) {
    if (quarantined.has(Number(worker.id))) { diagnostic = "worker_recovering"; continue; }
    const temporary = managedTemporaryStorage(worker, config);
    if (!temporary && !managedVolumeAttachment(worker, volumes, config)) { diagnostic = "model_volume_missing"; continue; }
    const ports = worker.ports as Record<string, { HostPort?: string }[]> | undefined;
    const port = ports?.["18290/tcp"]?.[0]?.HostPort;
    if (!port || !worker.public_ipaddr) continue;
    const directUrl = `https://${worker.public_ipaddr}:${port}`;
    try {
      const health = await (runtime.healthRequest ?? clipweaveWorkerRequest)(`${directUrl}/clipweave/health`);
      if (health.protocol !== 2 || health.managed_volume !== true || health.profile !== config.profile) { diagnostic = "worker_protocol_mismatch"; continue; }
      if (temporary && health.storage_mode !== "temporary") { diagnostic = "worker_protocol_mismatch"; continue; }
      if (health.recovering === true) { diagnostic = "worker_recovering"; continue; }
      if (health.ready !== true) { diagnostic = "worker_unresponsive"; continue; }
      if (health.busy !== false) { diagnostic = "worker_busy"; continue; }
      return { worker, directUrl, diagnostic: null, workerCapabilities: Array.isArray(health.capabilities) ? health.capabilities.filter(value => typeof value === "string") as string[] : [] };
    } catch (error) {
      diagnostic = "worker_health_failed";
      const code = error && typeof error === "object" && "code" in error &&
        typeof error.code === "string" && /^[A-Z][A-Z0-9_]{0,49}$/.test(error.code) ? error.code : null;
      const httpStatus = error instanceof ClipweaveWorkerRequestError ? error.status ?? null : null;
      const instanceId = Number(worker.id);
      void logVastWorkerEvent({
        event: "worker_health_probe_failed", profile: config.profile, instance_id: instanceId,
        event_key: `worker-health:${instanceId}:${code ?? httpStatus ?? "unknown"}:${Math.floor(Date.now() / 60000)}`,
        details: { code, http_status: httpStatus, container_port: 18290 },
      }).catch(() => {});
    }
  }
  if(runtime.existingOnly)return {worker:null,directUrl:null,diagnostic};
  const active = workers.filter(w => !managedDockerLaunchFailure(w) && !["exited", "stopped", "destroyed"].includes(String(w.actual_status)) && w.intended_status !== "stopped");
  if (active.length >= Math.min(config.activeMaxWorkers, Math.max(1, demand))) return { worker: null, directUrl: null, diagnostic };
  const recoveryBudget = await runtimeRecoveryBudget(config.profile);
  if (recoveryBudget.blocked) return { worker: null, directUrl: null, diagnostic: "worker_recovery_exhausted" };
  const admin = adminClient(), token = crypto.randomUUID(), now = new Date();
  const claim = await admin.from(TABLE).update({ lease_token: token, lease_until: new Date(Date.now() + 120000).toISOString() })
    .eq("profile", config.profile).lt("lease_until", now.toISOString()).select("state").maybeSingle();
  if (claim.error) throw claim.error;
  if (!claim.data) return { worker: null, directUrl: null, diagnostic: "provider_not_ready" };
  const state: Row = { ...(claim.data.state ?? {}) };
  const save = async () => {
    const result = await admin.from(TABLE).update({ state, lease_until: new Date(Date.now() + 120000).toISOString() })
      .eq("profile", config.profile).eq("lease_token", token).select("profile").maybeSingle();
    if (result.error || !result.data) throw new Error("Managed worker allocation lease lost.");
  };
  try {
    if(runtime.rentalId){
      const rental=await admin.from("comfyTR_gpu_rentals").select("status,current_job").eq("id",runtime.rentalId).single();
      if(rental.error)throw rental.error;
      if(rental.data?.status!=="active" || !rental.data.current_job) return {worker:null,directUrl:null,diagnostic:"rental_releasing"};
    }
    // Preserve any already-assigned native render during migration.
    const nativeRunning = inventory.filter(w => String(w.label ?? "").startsWith(config.workerLabelPrefix) &&
      !isManaged(w) && !["exited", "stopped"].includes(String(w.actual_status)));
    if (nativeRunning.length) throw new Error("A native worker must finish or be removed before storage-backed allocation.");
    if (!runtime.rentalId) await request(`endptjobs/${config.endpointId}/`, "PUT", { min_load: 0, max_workers: 0, cold_workers: 0, endpoint_state: "suspended" });
    // Re-read under the durable lease: a competing invocation may have created
    // this same volume's worker after the outer inventory was read.
    const fresh = (await readVastOwnedInstances()).filter(managed);
    const previousRecoveries = Array.isArray(state.managedLaunchFailures) ? state.managedLaunchFailures as Row[] : [];
    const failures = previousRecoveries.filter(item => Number(item.at) > Date.now() - LAUNCH_RECOVERY_WINDOW_MS);
    for (const failed of fresh.filter(managedDockerLaunchFailure)) {
      const id = Number(failed.id), machine = Number(failed.machine_id);
      if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(machine) || machine <= 0) continue;
      const { data: assigned, error: assignedError } = await admin.from("comfyTR_render_jobs").select("id")
        .in("status", ["submitting", "queued", "running"]).contains("worker_metadata", { vast_worker: { instance_id: id } }).limit(1);
      if (assignedError) throw assignedError;
      if (assigned?.length) return { worker: null, directUrl: null, diagnostic: "worker_launch_assigned" };
      const detail = await request(`instances/${id}/`);
      const current = detail.instances as Row | null;
      if (!current || Number(current.id) !== id || Number(current.machine_id) !== machine || current.label !== failed.label || !managedDockerLaunchFailure(current))
        return { worker: null, directUrl: null, diagnostic: "provider_not_ready" };
      if (!failures.some(item => Number(item.instanceId) === id)) failures.push({ instanceId: id, machineId: machine, at: Date.now() });
      state.managedLaunchFailures = failures;
      await save();
      debugLog("render-allocation", "launch_failure_removed", { profile: config.profile, instanceId: id, machineId: machine, recentFailures: failures.length }, "error");
      await logVastWorkerEvent({ event_key: `managed-launch-failure:${id}`, event: "startup_failure_detected", profile: config.profile,
        instance_id: id, details: { machine_id: machine, container_started: false,
          reason: failedVastContainerCreation(String(current.actual_status), String(current.status_msg ?? "")) ? "container_creation_failed" : "docker_invalid_port" } });
      await request(`instances/${id}/`, "DELETE");
      if (Number((state[allocationKey] as Row | undefined)?.instanceId) === id) delete state[allocationKey];
      await save();
      // Only this GPU contract is removed; its separate model volume is untouched.
      return { worker: null, directUrl: null, diagnostic: failures.length >= MAX_LAUNCH_RECOVERIES ? "worker_launch_retry_limit" : "worker_launch_failed" };
    }
    if (failures.length >= MAX_LAUNCH_RECOVERIES) return { worker: null, directUrl: null, diagnostic: "worker_launch_retry_limit" };
    // Quarantined contracts remain counted until provider deletion is confirmed;
    // never restart them merely because their provider state became stopped.
    const freshQuarantine = await quarantinedVastWorkerIds(config.profile);
    if (fresh.some(w => freshQuarantine.has(Number(w.id)))) return { worker: null, directUrl: null, diagnostic: "worker_recovering" };
    let worker = fresh.find(w => ["exited", "stopped"].includes(String(w.actual_status)) || w.intended_status === "stopped");
    const pending = state[allocationKey] as Row | undefined;
    if (!worker && fresh.length >= Math.min(config.activeMaxWorkers, Math.max(1, demand))) return { worker: null, directUrl: null, diagnostic };
    if (!worker && pending?.attempted) {
      const found = fresh.find(w => w.label === pending.label);
      if (found) worker = found;
      else if (pending.instanceId) {
        const detail = await request(`instances/${Number(pending.instanceId)}/`);
        if (detail.instances) return { worker: null, directUrl: null, diagnostic: "provider_not_ready" };
        delete state[allocationKey]; await save();
      } else return { worker: null, directUrl: null, diagnostic: "provider_not_ready" };
    }
    const account = await request("users/current/");
    if (typeof account.credit === "number" && Number.isFinite(account.credit) && account.credit <= 0) throw vastManagedFundingError();
    const choice = worker ? undefined : await choose(fresh, recoveryBudget.blockedMachines);
    // "No offer" repeats every pass; the dispatcher's change-only log records it.
    if (worker || choice) debugLog("render-allocation", worker ? "resuming_stopped_worker" : "offer_chosen", {
      profile: config.profile, demand, existing: fresh.length,
      ...(worker ? { instanceId: worker.id, machineId: worker.machine_id } : {}),
      ...(choice ? { machineId: choice.offer.machine_id, offerId: choice.offer.id, dph: choice.offer.dph_total,
        gpu: choice.offer.gpu_name ?? null, storage: !choice.volume ? "temporary" : isRuntimeVolume(choice.volume) ? "runtime" : "persistent" } : {}),
    });
    if (!worker && choice && recoveryBudget.blockedMachines.has(Number(choice.offer.machine_id)))
      return { worker: null, directUrl: null, diagnostic: "offer_unavailable" };
    if (!worker && choice && failures.some(item => Number(item.machineId) === Number(choice.offer.machine_id)))
      return { worker: null, directUrl: null, diagnostic: "offer_unavailable" };
    if (!worker && choice) {
      const volume = choice.volume;
      const runtimeVolume = isRuntimeVolume(volume), fullModelVolume = !!volume && !runtimeVolume;
      const diskGb = fullModelVolume ? 40 : Number(choice.temporaryDiskGb);
      if (!fullModelVolume && (!Number.isSafeInteger(diskGb) || diskGb < vastTemporaryDiskGb(config.profile))) throw new Error("Temporary model disk is too small.");
      const free = volume ? (await readVastOwnedVolumes()).find(v => Number(v.id) === volume.id && Number(v.machine_id) === volume.machineId &&
        (v.label ?? v.name) === volume.label && Number(v.disk_space ?? v.size) >= (runtimeVolume ? VAST_RUNTIME_VOLUME_GB : vastModelVolumeSize(config.profile)) &&
        ["created", "running", "active", "online", "ready", "available", "unmounted"].includes(String(v.status ?? "").toLowerCase()) &&
        Array.isArray(v.instances) && v.instances.length === 0 && affordableVastStorage(v.storage_total_cost, runtimeVolume ? "runtime" : "models")) : null;
      if (volume && !free) return { worker: null, directUrl: null, diagnostic: runtime.rentalId ? "offer_unavailable" : "provider_not_ready" };
      if (volume && Number(choice.offer.machine_id) !== volume.machineId) throw new Error("GPU and model volume are on different machines.");
      // Refresh the market immediately before creating a contract. A quote
      // returned earlier in selection may already refer to an expired ask.
      const quotes = await request("bundles/", "POST", { ...choice.searchQuery,
        machine_id: { eq: Number(choice.offer.machine_id) }, rented: { eq: false }, rentable: { eq: true },
        type: "on-demand", allocated_storage: diskGb,
        disk_space: { ...(choice.searchQuery?.disk_space as Row | undefined), gte: diskGb }, limit: 100, order: [["dph_total", "asc"]] });
      const offers = Array.isArray(quotes.offers) ? (quotes.offers as Row[]).filter(o =>
        Number(o.machine_id) === Number(choice.offer.machine_id) && Number(o.dph_total) > 0 &&
        Number(o.dph_total) <= Number(choice.offer.dph_total)) : [];
      const offer = offers.find(o => Number(o.id) === Number(choice.offer.id)) ?? offers.sort((a, b) => Number(a.dph_total) - Number(b.dph_total))[0];
      if (!offer) {
        debugLog("render-allocation", "offer_gone_at_requote", { profile: config.profile, machineId: choice.offer.machine_id, quoted: offers.length }, "warn");
        return { worker: null, directUrl: null, diagnostic: "offer_unavailable" };
      }
      const params = new URLSearchParams({ select_filters: JSON.stringify({ hash_id: { eq: choice.templateHash } }) });
      const templates = await request(`template/?${params}`);
      const template = (templates.templates as Row[] | undefined)?.find(t => t.hash_id === choice.templateHash);
      if (!template || typeof template.image !== "string" || typeof template.onstart !== "string") throw new Error("Managed worker template unavailable.");
      const env = managedTemplateEnvironment(template.env);
      if (!env.CLIPWEAVE_WORKER_SECRET || !env.CLIPWEAVE_WORKER_TLS_CERT_B64 || !env.CLIPWEAVE_WORKER_TLS_KEY_B64)
        throw new Error("Managed worker HTTPS authentication is not configured.");
      Object.assign(env, { CLIPWEAVE_MANAGED_VOLUME_WORKER: "true", CLIPWEAVE_MODEL_STORAGE: fullModelVolume ? "persistent" : "temporary", H3_RENDER_PROFILE: config.profile, H3_START_MODE: runtime.jobMode ?? "ref2va" });
      const prepare = vastStoragePrepares().find(prefix => String(template.onstart).startsWith(prefix));
      const original = prepare ? template.onstart.slice(prepare.length) : template.onstart;
      const source = await (runtime.handlerSource ?? (() => signedManagedWorkerSource(MANAGED_VAST_HANDLER_SOURCE)))();
      if (new URL(source.url).protocol !== "https:" || !/^[a-f0-9]{64}$/.test(source.sha256)) throw new Error("Invalid managed worker source.");
      const install = `import urllib.request,hashlib,pathlib; data=urllib.request.urlopen(${JSON.stringify(source.url)},timeout=60).read(); assert hashlib.sha256(data).hexdigest()==${JSON.stringify(source.sha256)}, "Worker source checksum mismatch"; pathlib.Path("/handler.py").write_bytes(data)`;
      const installer = `python3.12 -c ${shellQuote(install)} || { echo 'CLIPWEAVE_HANDLER_INSTALL_FAILED'; exit 1; }; `;
      const onstart = vastStoragePrepare(volume) + installer + original;
      if (onstart.length > 4048) throw new Error("Managed worker startup command exceeds the provider limit.");
      const label = fullModelVolume ? prefix + volume.id + ":" + token.slice(0, 8) + (runtime.fast ? ":fast" : "")
        : temporaryPrefix + diskGb + ":" + token.slice(0, 8) + (runtimeVolume ? ":rv" + volume!.id : "") + (runtime.fast ? ":fast" : "");
      state[allocationKey] = { label, volumeId: volume?.id ?? null, storageMode: fullModelVolume ? "persistent" : runtimeVolume ? "runtime" : "temporary", diskGb,
        machineId: Number(offer.machine_id), offerId: Number(offer.id), attempted: true, startedAt: Date.now() };
      await save();
      let created: Row;
      try {
        created = await request(`asks/${Number(offer.id)}/`, "PUT", { client_id: "me", image: managedRenderWorkerImage(template.image), label, disk: diskGb,
          runtype: "ssh_proxy", target_state: "stopped", cancel_unavail: false, env, onstart,
          ...(volume ? { volume_info: { create_new: false, volume_id: volume.id, mount_path: "/data" } } : {}) });
      } catch (error) {
        const status = safeVastOperationError(error).provider_http_status;
        debugLog("render-allocation", "instance_create_failed", { profile: config.profile, offerId: offer.id, machineId: offer.machine_id, providerStatus: status ?? null, error: error instanceof Error ? error.message : String(error) }, "error");
        if (status && status >= 400 && status < 500 && status !== 408) {
          delete state[allocationKey]; await save();
          if(runtime.rentalId && status!==429)return {worker:null,directUrl:null,diagnostic:"offer_unavailable"};
        }
        throw error;
      }
      const id = Number(created.new_contract);
      if (!Number.isSafeInteger(id) || id <= 0) throw new Error("Managed worker creation was not confirmed.");
      (state[allocationKey] as Row).instanceId = id; await save();
      if (runtime.rentalId) {
        const started = await admin.rpc("comfyTR_confirm_gpu_allocation",{rental_uuid:runtime.rentalId,rate_cents:confirmedRateCents(offer.dph_total)});
        if (started.error) throw started.error;
      }
      debugLog("render-allocation", "instance_created", {
        profile: config.profile, instanceId: id, machineId: offer.machine_id, dph: offer.dph_total,
        gpu: offer.gpu_name ?? null, storage: fullModelVolume ? "persistent" : runtimeVolume ? "runtime" : "temporary", diskGb, label,
      });
      worker = (await request(`instances/${id}/`)).instances as Row;
      if (!worker || Number(worker.id) !== id || worker.label !== label || Number(worker.machine_id) !== Number(offer.machine_id))
        throw new Error("Created worker identity was not confirmed.");
    }
    // No existing worker and nothing on the market to rent under the group filters.
    if (!worker) return { worker: null, directUrl: null, diagnostic: choice ? "provider_not_ready" : "offer_unavailable" };
    const temporary = managedTemporaryStorage(worker, config);
    const attached = temporary || (!String(worker.label ?? "").startsWith(temporaryPrefix) && managedVolumeAttachment(worker, await readVastOwnedVolumes(), config));
    const runtimeVolumeId = Number(String(worker.label ?? "").match(/:rv(\d+)(?::fast)?$/)?.[1]);
    if (temporary && runtimeVolumeId > 0) {
      // The worker installs on temporary disk by itself when the software
      // volume is absent, so a missing mount is recorded but never blocks it.
      const mounted = (await readVastOwnedVolumes().catch(() => [])).some(v => Number(v.id) === runtimeVolumeId &&
        Number(v.machine_id) === Number(worker.machine_id) && Array.isArray(v.instances) && v.instances.some((x: unknown) => Number(x) === Number(worker.id)));
      if (!mounted) debugLog("render-allocation", "runtime_volume_missing", { profile: config.profile, instanceId: worker.id, volumeId: runtimeVolumeId }, "warn");
    }
    if (!attached) {
      // Some provider versions ignore target_state on creation. Read actual
      // state and stop an unassigned worker if its atomic attachment is missing.
      debugLog("render-allocation", "model_volume_missing", { profile: config.profile, instanceId: worker.id }, "error");
      if (worker.intended_status !== "stopped") await request(`instances/${Number(worker.id)}/`, "PUT", { state: "stopped" });
      return { worker: null, directUrl: null, diagnostic: "model_volume_missing" };
    }
    // Honor actual provider state: some API versions ignore target_state. The
    // volume is requested atomically at creation and independently read back;
    // a worker that really stayed stopped is activated only after that proof.
    if (worker.intended_status !== "running") await request(`instances/${Number(worker.id)}/`, "PUT", { state: "running" });
    return { worker: null, directUrl: null, diagnostic: "provider_not_ready" };
  } finally {
    await admin.from(TABLE).update({ lease_token: null, lease_until: new Date(0).toISOString() })
      .eq("profile", config.profile).eq("lease_token", token);
  }
}
