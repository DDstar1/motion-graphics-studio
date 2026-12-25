import "server-only";
import { coalescedRead, VAST_INSTANCE_LIST_TTL_MS } from "../coalesced-read.ts";
import { sleepCheckedStandby, waitForStandbyReady } from "../vast-standby-readiness.ts";
import { logVastWorkerEvent } from "./vast-worker-events.ts";
import { VAST_STARTUP_TIMEOUT_MS } from "../vast-queue-policy.ts";
import { VAST_RENDER_IDLE_MS } from "../vast-idle-policy.ts";
import { replaceableVastStartup, vastSearchParams, workerQualityFilters, renderDatacenterOnly, isDatacenterOffer,
  RENDER_GPU_HOURLY_CAP_USD, applyRenderHostLimits } from "../vast-startup-policy.ts";
import { clipweaveWorkerRequest } from "../clipweave-worker-client.ts";
import { fetchStartupLog } from "../startup-log-fetch.ts";
import { expectedVastModels, normalizeGpuIds, positiveId, vastWorkerIsStopped, type VastGpuIdentity } from "../vast-passive-inspection.ts";
import { annotateVastTransportError, vastHttpRequestError } from "../vast-operation-error.ts";
import { observeVolumePrices } from "./volume-observations.ts";
import { rankVastOffers, VAST_HOST_RANKING_VERSION } from "../vast-host-ranking.ts";
import { loadVastHostHistory } from "./vast-host-history.ts";
import { loadVastModelVolumes, quoteVastModelStorage } from "./vast-model-volumes.ts";
import { VAST_VOLUME_BUDGET_HOURS } from "../vast-volume-budget.ts";
import { VAST_MODEL_CONTAINER_GB, vastTemporaryDiskGb, vastModelVolumeLaunchArgs, vastModelVolumeMount,
  isRuntimeVolume, vastRuntimeVolumesEnabled, vastModelVolumesEnabled, type VastStorageKind } from "../vast-model-volume-policy.ts";
import { getVastRetainedWorkerCount, parkVastModelInstances, prepareVastModelVolume, profileMaintenanceReleased, type VolumeEnrollment } from "./vast-volume-enrollment.ts";
import { routeManagedVolumeWorker, type ManagedVastChoice } from "./vast-managed-volume-worker.ts";
import { quarantinedVastWorkerIds } from "./vast-worker-recovery.ts";
export { safeVastOperationError } from "../vast-operation-error.ts";

const VAST_API = "https://console.vast.ai/api/v0";
const VAST_ROUTER = "https://run.vast.ai/route/";
export type RenderProfile = "standard" | "enhanced";
const FAST_GPU_HOURLY_CAP = 1.25;

type VastProfileConfig = {
  profile: RenderProfile;
  endpointId: number;
  endpointName: string;
  workerLabelPrefix: string;
  activeMaxWorkers: number;
};

function profileConfig(profile: RenderProfile): VastProfileConfig {
  const enhanced = profile === "enhanced";
  const endpointIdRaw = enhanced
    ? process.env.VAST_BF16_ENDPOINT_ID
    : process.env.VAST_INT8_ENDPOINT_ID ?? process.env.VAST_ENDPOINT_ID ?? "48853";
  const endpointId = Number(endpointIdRaw);
  const endpointName = enhanced
    ? process.env.VAST_BF16_ENDPOINT_NAME?.trim()
    : (process.env.VAST_INT8_ENDPOINT_NAME ?? process.env.VAST_ENDPOINT_NAME ?? "clipweave-minimax-h3").trim();
  if (!Number.isInteger(endpointId) || endpointId <= 0 || !endpointName)
    throw new Error(
      enhanced
        ? "Enhanced motion fidelity is not configured yet. Please choose Standard."
        : "Standard motion fidelity is not configured on this deployment.",
    );
  const workerLimit = enhanced ? process.env.VAST_BF16_MAX_WORKERS : process.env.VAST_INT8_MAX_WORKERS ?? process.env.VAST_MAX_WORKERS;
  return {
    profile,
    endpointId,
    endpointName,
    workerLabelPrefix: `${endpointName}:${endpointId}:`,
    activeMaxWorkers: Math.max(1, Math.floor(Number(workerLimit ?? 1)) || 1),
  };
}

// One Standard cold worker is retained; Enhanced remains demand-driven.
export function vastStandbyEnabled(profile: RenderProfile = "standard") {
  // Explicitly suspended by the creator. The legacy flag alone cannot restart
  // proactive rentals; re-enabling requires this new, deliberate opt-in too.
  return profile === "standard" && process.env.VAST_STANDBY_MODE === "enabled" &&
    process.env.VAST_STANDBY_ENABLED !== "false";
}

export function configuredRenderWorkerLimit(profile: RenderProfile) {
  return profileConfig(profile).activeMaxWorkers;
}

export function isRenderProfileConfigured(profile: RenderProfile) {
  try {
    profileConfig(profile);
    return true;
  } catch {
    return false;
  }
}

export type RouteGrant = { url?: string; direct_url?: string; request_idx?: number; status?: string; signature?: string; [key: string]: unknown };
type VastSession = { id: string; auth_data: RouteGrant; url: string };

function hasTrackedRequest(grant: RouteGrant) {
  return typeof grant.signature === "string" && grant.signature.length > 0 &&
    Number.isSafeInteger(grant.request_idx) && Number(grant.request_idx) > 0 &&
    typeof grant.reqnum === "number" && Number.isSafeInteger(grant.reqnum) && grant.reqnum >= 0 &&
    typeof grant.cost === "number" && Number.isFinite(grant.cost) && grant.cost > 0;
}

function accountKey() {
  const key = process.env.VASTAI_API_KEY?.trim();
  if (!key) throw new Error("Vast is not configured on this deployment.");
  return key;
}

async function jsonRequest(url: string, key: string, body?: unknown, timeoutMs = 15000, method?: string, retried = false): Promise<Record<string, unknown>> {
  const requestMethod = method ?? (body === undefined ? "GET" : "POST");
  let response: Response;
  try {
    response = await fetch(url, {
      method: requestMethod,
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) { throw annotateVastTransportError(error, url, requestMethod); }
  const data = await response.json().catch(() => ({})) as Record<string, unknown>;
  // Honor a short provider backoff for reads only; never replay a rental or other mutation.
  if (response.status === 429 && requestMethod === "GET" && !retried) {
    const seconds = Number(response.headers.get("retry-after") ?? data.retry_after ?? 1);
    if (Number.isFinite(seconds) && seconds >= 0 && seconds <= 5) {
      await new Promise(resolve => setTimeout(resolve, Math.max(250, seconds * 1000)));
      return jsonRequest(url, key, body, timeoutMs, method, true);
    }
  }
  if (!response.ok) throw vastHttpRequestError(url, requestMethod, response.status, response.headers.get("retry-after"), data);
  return data;
}

// How long a worker stays running after its last render before Vast may stop
// it. A stopped worker's GPU is often re-rented within minutes, forcing a
// 10-20 minute fresh boot, so keeping it warm makes follow-up renders instant.
const WARM_SECONDS = VAST_RENDER_IDLE_MS / 1000;

// Check before waking a retained GPU. Vast may allow a resume while refusing
// the endpoint activation needed to deliver work to that same GPU.
export async function assertVastActivationFunding(profileName: RenderProfile) {
  const profile = profileConfig(profileName);
  const data = await jsonRequest(`${VAST_API}/endptjobs/${profile.endpointId}/`, accountKey());
  const endpoint = data.result as Record<string, unknown> | undefined;
  if (!["stopped", "suspended"].includes(String(endpoint?.endpoint_state))) return;
  const user = await jsonRequest(`${VAST_API}/users/current/`, accountKey());
  const credit = user.credit;
  if (typeof credit === "number" && Number.isFinite(credit) && credit < 5)
    throw vastHttpRequestError(`${VAST_API}/endptjobs/${profile.endpointId}/`, "PUT", 403, null,
      { msg: "insufficient credit. A minimum of 5.0 dollars is required to create endpoint group." });
}

async function updateEndpoint(profile: VastProfileConfig, settings: { max_workers: number; cold_workers: number; endpoint_state?: "suspended" }, activate = false) {
  const result = await jsonRequest(`${VAST_API}/endptjobs/${profile.endpointId}/`, accountKey(), {
    min_load: 0,
    inactivity_timeout: settings.max_workers > 0 ? Math.max(WARM_SECONDS, VAST_STARTUP_TIMEOUT_MS / 1000) : WARM_SECONDS, ...settings,
    ...(activate ? { endpoint_state: "active" } : {}),
  }, 15000, "PUT");
  if (result.success === false) throw new Error("Vast could not update endpoint capacity.");
  return result;
}

// Worker limits and endpoint state are independent. A stopped/suspended
// endpoint cannot recruit even with a positive limit, so restore both before routing.
async function endpointKey(profile: VastProfileConfig, workerDemand = 1) {
  const data = await jsonRequest(`${VAST_API}/endptjobs/${profile.endpointId}/`, accountKey());
  const endpoint = data.result as Record<string, unknown> | undefined;
  const key = endpoint?.api_key;
  if (typeof key !== "string" || !key) throw new Error("Vast endpoint credentials are unavailable.");
  const mustActivate = ["stopped", "suspended"].includes(String(endpoint?.endpoint_state));
  // Zero means borrow an existing worker without changing its pool's capacity.
  if (workerDemand > 0) {
    const retained = await getVastRetainedWorkerCount(profile.workerLabelPrefix, profile.activeMaxWorkers);
    const cold = Math.max(vastStandbyEnabled(profile.profile) ? 1 : 0,
      retained ?? Math.min(profile.activeMaxWorkers, Number(endpoint?.cold_workers ?? 0)));
    const desired = Math.min(profile.activeMaxWorkers, Math.max(1, Math.floor(workerDemand), cold));
    if (Number(endpoint?.max_workers) !== desired || Number(endpoint?.cold_workers ?? 0) !== cold ||
        Number(endpoint?.inactivity_timeout ?? 0) < Math.max(WARM_SECONDS, VAST_STARTUP_TIMEOUT_MS / 1000) ||
        mustActivate)
      // Re-activating an already active endpoint unnecessarily triggers Vast's
      // minimum-credit check and can strand an existing paid worker.
      await updateEndpoint(profile, { max_workers: desired, cold_workers: cold }, mustActivate);
  }
  return key;
}

// Once a real render owns a capacity session, restore the creator's normal
// post-render idle policy. Leave the cron a 15-minute margin to retain the disk
// after the application’s warm window before native scale-to-zero can destroy it.
export async function restoreVastIdleTimeout(profileName: RenderProfile) {
  const profile = profileConfig(profileName);
  const result = await jsonRequest(`${VAST_API}/endptjobs/${profile.endpointId}/`, accountKey(),
    { inactivity_timeout: WARM_SECONDS + 15 * 60 }, 15000, "PUT");
  if (result.success === false) throw new Error("Vast could not restore the idle timeout.");
}

// Rank eligible machines using completed renders, startup timing and host evidence.
// Standard compares all verification levels; Enhanced retains verified-first search.
const preferenceChecks = new Map<string, { until: number; task: Promise<ManagedVastChoice | undefined> }>();
// Managed authenticated workers prefer separate volumes, with temporary-disk
// fallback when persistent storage cannot be admitted. The override is legacy.
// The legacy switch selects managed routing; it no longer forbids temporary fallback.
const requiresModelVolume = () => process.env.VAST_REQUIRE_MODEL_VOLUME !== "false";
export const usesManagedVastVolumeWorkers = requiresModelVolume;
async function selectRecruitmentCapacity(profile: VastProfileConfig, workerDemand = 0, leasedInventory?: Record<string, unknown>[], excludedMachines?: ReadonlySet<number>) {
  const requestedWorkers = Math.min(profile.activeMaxWorkers, Math.max(0, Math.floor(workerDemand)));
  const cacheKey = `${profile.endpointId}:${requestedWorkers || "inspection"}${excludedMachines?.size ? ":exclude:" + [...excludedMachines].sort((a,b) => a-b).join(",") : ""}`;
  const previous = preferenceChecks.get(cacheKey);
  if (previous && previous.until > Date.now()) return previous.task;
  const task = (async () => {
    const [workers, data, history, storage] = await Promise.all([
      leasedInventory ? Promise.resolve(leasedInventory) : endpointInstances(profile),
      jsonRequest(`${VAST_API}/autojobs/`, accountKey()),
      loadVastHostHistory(profile.profile, Date.now()),
      loadVastModelVolumes(profile.profile),
    ]);
    const activeWorkers = workers.filter(worker => worker.intended_status === "running" ||
      ["running", "loading", "creating", "initializing", "scheduling"].includes(String(worker.actual_status)));
    observeVolumePrices(activeWorkers);
    const hasWorkers = activeWorkers.length > 0;
    const requiredVolume = requiresModelVolume();
    const storageKind: VastStorageKind = vastRuntimeVolumesEnabled() ? "runtime" : "models";
    const needsNewWorker = requestedWorkers > activeWorkers.length;
    // Existing capacity already covers this demand. Do not clear its volume
    // binding or buy another volume on status polls. Inspection never buys one.
    if (requiredVolume && (!requestedWorkers || !needsNewWorker)) return;
    const groups = (Array.isArray(data.results) ? data.results : []) as Record<string, unknown>[];
    if (requiredVolume && !groups.some(row => Number(row.endpoint_id) === profile.endpointId))
      throw new Error("A storage-backed Vast worker group must be configured before starting another GPU.");
    for (const group of groups.filter(row => Number(row.endpoint_id) === profile.endpointId)) {
      const query = structuredClone(group.search_query) as Record<string, Record<string, unknown>>;
      if (!query || typeof query !== "object" || Array.isArray(query)) {
        if (requiredVolume) throw new Error("The worker group's storage-backed search configuration is unavailable.");
        continue;
      }
      // machine_id.eq is our previous recruitment choice. Remove only that
      // equality for the new market lookup, retaining failed-host exclusions.
      // Unknown operator mounts retain their original machine binding. Never
      // broaden their search or attach their volume to another physical host.
      try { vastModelVolumeMount(group.launch_args); }
      catch {
        if (requiredVolume) throw new Error("The worker group's storage binding needs attention before another GPU can start.");
        console.warn("Preserving an unmanaged Vast volume worker group"); continue;
      }
      const preference = (launchArgs: unknown) => JSON.stringify([
        Object.entries(query.total_flops ?? {}).sort(([a], [b]) => a.localeCompare(b)),
        Object.entries(query.dph_total ?? {}).sort(([a], [b]) => a.localeCompare(b)),
        Object.entries(query.machine_id ?? {}).sort(([a], [b]) => a.localeCompare(b)),
        Object.entries(query.verified ?? {}).sort(([a], [b]) => a.localeCompare(b)),
        Object.entries(query.disk_space ?? {}).sort(([a], [b]) => a.localeCompare(b)),
        Object.entries(query.cpu_ram ?? {}).sort(([a], [b]) => a.localeCompare(b)), launchArgs ?? null]);
      const previousPreference = preference(group.launch_args);
      Object.assign(query, workerQualityFilters(query));
      // Datacenter-only, $1.00/h, 64 GB RAM and the storage/download price limits.
      applyRenderHostLimits(query, profile.profile);
      const baseDiskGb = Math.max(Number(query.disk_space?.gte ?? 0),
        requiredVolume ? vastTemporaryDiskGb(profile.profile) : profile.profile === "standard" ? 80 : 150);
      query.disk_space = { ...query.disk_space, gte: baseDiskGb };
      if (query.machine_id) {
        delete query.machine_id.eq;
        delete query.machine_id.in;
        if (!Object.keys(query.machine_id).length) delete query.machine_id;
      }
      if (excludedMachines?.size) query.machine_id = { ...query.machine_id,
        notin: [...new Set([...(Array.isArray(query.machine_id?.notin) ? query.machine_id.notin : []), ...excludedMachines])] };
      const allQuery: Record<string, unknown> = { ...query, type: "on-demand", allocated_storage: Number(query.disk_space?.gte ?? (profile.profile === "standard" ? 80 : 150)), limit: 1000, order: [["dph_total", "asc"]] };
      if (profile.profile === "standard") delete allQuery.verified;
      const initialQuery = profile.profile === "standard" ? allQuery : { ...allQuery, verified: { eq: true } };
      const result = await jsonRequest(`${VAST_API}/bundles/?q=${encodeURIComponent(JSON.stringify(initialQuery))}`, accountKey(), undefined, 8000);
      if (!Array.isArray(result.offers)) throw new Error("Vast offer availability is unavailable.");
      let verified: boolean | undefined = profile.profile === "standard" ? undefined : result.offers.length > 0;
      let offers = result.offers as Record<string, unknown>[];
      if (verified === false) {
        const fallbackQuery = { ...allQuery, verified: { eq: false } };
        const fallback = await jsonRequest(`${VAST_API}/bundles/?q=${encodeURIComponent(JSON.stringify(fallbackQuery))}`, accountKey(), undefined, 8000);
        if (!Array.isArray(fallback.offers)) throw new Error("Vast offer availability is unavailable.");
        offers = fallback.offers as Record<string, unknown>[];
      }
      // Preserve the full temporary-disk quotes before 40 GB volume-backed
      // quotes replace matching asks. A smaller quote must never rent bare disk.
      const temporaryOffers = [...offers];
      const modelVolumes = new Map(storage.volumes.filter(volume => !requiredVolume || volume.storageHourlyUsd !== null)
        .map(volume => [volume.machineId, volume]));
      const modelVolumeMachines = new Set<number>(), runtimeVolumeMachines = new Set<number>();
      for (const volume of modelVolumes.values()) if (isRuntimeVolume(volume)) runtimeVolumeMachines.add(volume.machineId);
      // Only unbound volumes enter this map, so overflow can use another free
      // cache while existing workers keep their own mounts untouched.
      const addVolumeOffers = async (machines: number[]) => {
        const volumeQuery = { ...initialQuery, allocated_storage: VAST_MODEL_CONTAINER_GB,
          disk_space: { ...query.disk_space, gte: VAST_MODEL_CONTAINER_GB },
          machine_id: { ...query.machine_id, in: machines } };
        // A retained volume is the first eligible preference for both profiles.
        delete (volumeQuery as Record<string, unknown>).verified;
        try {
          const cached = await jsonRequest(`${VAST_API}/bundles/?q=${encodeURIComponent(JSON.stringify(volumeQuery))}`, accountKey(), undefined, 8000);
          if (!Array.isArray(cached.offers)) throw new Error("Volume offers unavailable");
          const volumeOffers = (cached.offers as Record<string, unknown>[]).filter(offer => machines.includes(Number(offer.machine_id)));
          for (const offer of volumeOffers) modelVolumeMachines.add(Number(offer.machine_id));
          // The same GPU's 40 GB container quote replaces its 80/150 GB quote;
          // that smaller allocation is valid only when its model volume mounts.
          const ids = new Set(volumeOffers.map(offer => Number(offer.id)));
          offers = [...offers.filter(offer => !ids.has(Number(offer.id))), ...volumeOffers];
        } catch {
          if (requiredVolume) throw new Error("Existing model-volume GPU availability could not be verified. Waiting before allocating another cache.");
          console.warn("Vast retained-volume GPU quotes deferred");
        }
      };
      const fullModelMachines = [...modelVolumes.values()].filter(volume => !isRuntimeVolume(volume)).map(volume => volume.machineId);
      if (fullModelMachines.length) await addVolumeOffers(fullModelMachines);
      const excluded = new Set(Array.isArray(query.machine_id?.notin) ? query.machine_id.notin.map(Number) : []);
      const standardAllowsCommunityHosts = profile.profile === "standard";
      const eligibleOffers = () => offers.filter(offer => (standardAllowsCommunityHosts || !renderDatacenterOnly() || isDatacenterOffer(offer)) && Number.isFinite(Number(offer.dph_total)) && Number(offer.dph_total) > 0 &&
        Number(offer.dph_total) <= Number(query.dph_total?.lte ?? Infinity) && Number(offer.machine_id) > 0 &&
        !excluded.has(Number(offer.machine_id)));
      observeVolumePrices(eligibleOffers());
      const storagePrices = requiredVolume && storage.available
        ? await quoteVastModelStorage(profile.profile, new Set(eligibleOffers().map(offer => Number(offer.machine_id))), storageKind).catch(() => new Map<number, number>())
        : new Map<number, number>();
      for (const volume of modelVolumes.values()) if (volume.storageHourlyUsd !== null)
        storagePrices.set(volume.machineId, volume.storageHourlyUsd * VAST_VOLUME_BUDGET_HOURS);
      const rank = () => rankVastOffers(eligibleOffers().filter(offer => !requiredVolume || storagePrices.has(Number(offer.machine_id))), history.history, { now: Date.now(),
        diskGb: Number(query.disk_space?.gte ?? (profile.profile === "standard" ? 80 : 150)),
        modelBytes: expectedVastModels(profile.profile).reduce((sum, model) => sum + (model.bytes ?? 0), 0),
        modelVolumeMachines, runtimeVolumeMachines, modelVolumeContainerGb: VAST_MODEL_CONTAINER_GB, modelVolumeMonthlyUsd: storagePrices,
        nonDatacenterOnly: standardAllowsCommunityHosts, costFirst: standardAllowsCommunityHosts });
      let ranked = rank(), enrollment: VolumeEnrollment | null = null;
      const initial = ranked[0];
      if (initial && !initial.retainedModelVolume && !initial.unresolvedStartupFailure && needsNewWorker && storage.available) {
        // Avoid buying empty storage for a request whose stopped endpoint cannot
        // activate. Existing active endpoints do not require the $5 activation floor.
        let funded = false;
        try {
          const capacity = await jsonRequest(`${VAST_API}/endptjobs/${profile.endpointId}/`, accountKey());
          const endpoint = capacity.result as Record<string, unknown> | undefined;
          funded = endpoint?.endpoint_state === "active";
          if (!funded && ["stopped", "suspended"].includes(String(endpoint?.endpoint_state))) {
            const user = await jsonRequest(`${VAST_API}/users/current/`, accountKey());
            funded = requiredVolume ? Number(user.credit) > 0 : Number(user.credit) >= 5;
          }
        } catch { /* Unknown activation funding never authorizes new storage. */ }
        if (funded) {
          const candidates = requiredVolume
            ? [...new Map(ranked.filter(row => !row.unresolvedStartupFailure).map(row => [row.machineId, row])).values()].slice(0, 5)
            : [initial];
          for (const candidate of candidates) {
            enrollment = await prepareVastModelVolume(profile.profile, candidate.machineId, true, storageKind)
              .catch(() => ({ status: "unavailable" as const }));
            if (enrollment.status === "lease_busy") throw new Error("Persistent model storage setup is in progress");
            if (enrollment.volume) {
              modelVolumes.set(enrollment.volume.machineId, enrollment.volume);
              if (isRuntimeVolume(enrollment.volume)) {
                runtimeVolumeMachines.add(enrollment.volume.machineId);
                if (enrollment.volume.storageHourlyUsd !== null)
                  storagePrices.set(enrollment.volume.machineId, enrollment.volume.storageHourlyUsd * VAST_VOLUME_BUDGET_HOURS);
              } else await addVolumeOffers([enrollment.volume.machineId]);
              ranked = rank();
              break;
            }
            if (enrollment.status === "budget_exceeded") break;
            if (!["unsupported", "budget_exceeded", "busy"].includes(enrollment.status)) break;
          }
        }
      }
      let selected = ranked[0], preferred = selected?.offer;
      const selectedVolume = selected?.retainedModelVolume ? modelVolumes.get(selected.machineId) ?? null : null;
      if (requiredVolume && !selectedVolume) {
        const temporary = rankVastOffers(temporaryOffers.filter(offer => (standardAllowsCommunityHosts || !renderDatacenterOnly() || isDatacenterOffer(offer)) && Number.isFinite(Number(offer.dph_total)) && Number(offer.dph_total) > 0 &&
          Number(offer.dph_total) <= Number(query.dph_total?.lte ?? Infinity) && Number(offer.machine_id) > 0 && !excluded.has(Number(offer.machine_id))),
          history.history, { now: Date.now(), diskGb: baseDiskGb,
            modelBytes: expectedVastModels(profile.profile).reduce((sum, model) => sum + (model.bytes ?? 0), 0),
            nonDatacenterOnly: standardAllowsCommunityHosts, costFirst: standardAllowsCommunityHosts });
        selected = temporary[0]; preferred = selected?.offer;
        if (!preferred || selected.unresolvedStartupFailure)
          throw new Error("No eligible GPU with sufficient temporary model disk is available. Waiting for another offer.");
      }
      if (requiredVolume && selected?.unresolvedStartupFailure)
        throw new Error("No eligible GPU without an unresolved startup failure is available. Waiting for another machine.");
      const launchArgs = vastModelVolumeLaunchArgs(group.launch_args, selectedVolume, baseDiskGb);
      if (selectedVolume && !isRuntimeVolume(selectedVolume)) query.disk_space = { ...query.disk_space, gte: VAST_MODEL_CONTAINER_GB };
      if (hasWorkers && !preferred) continue;
      // Vast restores verified=true when search_params omits verification.
      // Pin the selected host's explicit state so an unverified host is rentable.
      if (profile.profile === "standard" && preferred) verified = typeof preferred.verified === "boolean"
        ? preferred.verified : preferred.verification === "verified";
      if (!requiredVolume && hasWorkers && profile.profile === "standard" && !selectedVolume) {
        // Keep existing workers intact while allowing overflow on other affordable hosts.
        const machines = [...new Set(ranked.map(row => row.machineId))].slice(0, 3);
        query.machine_id = { ...query.machine_id, in: machines };
        query.verified = { in: [true, false] };
      } else {
        if (preferred) query.machine_id = { ...query.machine_id, eq: Number(preferred.machine_id) };
        if (selectedVolume) verified = typeof preferred?.verified === "boolean"
          ? preferred.verified : preferred?.verification === "verified";
        if (verified === undefined) delete query.verified;
        else query.verified = { eq: verified };
      }
      const choice: ManagedVastChoice | undefined = preferred && (selectedVolume || requiredVolume) ? {
        offer: preferred, volume: selectedVolume, temporaryDiskGb: selectedVolume && !isRuntimeVolume(selectedVolume) ? undefined : baseDiskGb,
        templateHash: String(group.template_hash), groupId: Number(group.id), searchQuery: query,
      } : undefined;
      if (preference(launchArgs) === previousPreference) return choice;
      const updated = await jsonRequest(`${VAST_API}/autojobs/${Number(group.id)}/`, accountKey(), {
        client_id: "me", autojob_id: group.id, template_hash: group.template_hash, template_id: group.template_id,
        endpoint_name: profile.endpointName, endpoint_id: profile.endpointId, gpu_ram: group.gpu_ram,
        launch_args: launchArgs, search_params: vastSearchParams(query),
      }, 15000, "PUT");
      if (updated.success === false) throw new Error("Vast rejected recruitment preference.");
      const summary = (row: typeof ranked[number]) => ({ machine_id: row.machineId,
        completed_renders: row.completedRenders, proven_tier: row.proven, unresolved_startup_failure: row.unresolvedStartupFailure,
        retained_model_volume: row.retainedModelVolume, container_disk_gb: row.containerDiskGb,
        verification_tier: row.verification, cold_start_median_ms: row.coldStartMedianMs, cold_start_samples: row.coldStartSamples,
        resume_median_ms: row.resumeMedianMs, resume_samples: row.resumeSamples, hourly_usd: row.hourlyUsd,
        estimated_first_hour_usd: row.firstHourUsd, storage_monthly_usd: row.storageMonthlyUsd,
        model_volume_monthly_usd: row.modelStorageMonthlyUsd });
      await logVastWorkerEvent({ event: "recruitment_ranked", profile: profile.profile,
        details: { version: VAST_HOST_RANKING_VERSION, worker_group_id: Number(group.id),
          history_available: history.available, eligible_offers: ranked.length,
          retained_volume_machines_checked: [...modelVolumes.keys()], retained_volume_machines_quoted: [...modelVolumeMachines],
          model_volume_inventory_available: storage.available, model_volume_id: selectedVolume?.id ?? null,
          storage_mode: selectedVolume ? "persistent" : "temporary", temporary_disk_gb: selectedVolume ? null : baseDiskGb,
          model_volume_storage_hourly_usd: selectedVolume?.storageHourlyUsd ?? null,
          model_volume_enrollment: enrollment?.status ?? null, model_volume_budget: enrollment?.budget ?? null,
          selected: ranked[0] ? summary(ranked[0]) : null, shortlist: ranked.slice(0, 3).map(summary) } })
        .catch(() => console.warn("Vast recruitment ranking audit deferred"));
      return choice;
    }
  })();
  preferenceChecks.set(cacheKey, { until: Date.now() + 60_000, task });
  try { return await task; } catch (error) { preferenceChecks.delete(cacheKey); throw error; }
}

// Operator setup can update recruitment without activating an endpoint, renting
// a GPU, or starting a render. Normal requests use the same selector above.
export async function refreshVastRecruitmentPreferences(profileName: RenderProfile) {
  await selectRecruitmentCapacity(profileConfig(profileName));
}

// Select/enroll storage for submitted demand without starting a GPU. Actual
// creation and the stopped-contract attachment check belong to the allocator.
export async function prepareVastRecruitmentForDemand(profileName: RenderProfile, demand: number) {
  return selectRecruitmentCapacity(profileConfig(profileName), demand);
}

// Stops every configured video endpoint. A missing Enhanced configuration is
// normal until its dedicated BF16 pool has been created.
export async function parkVastWorkers() {
  const result = { retained: [] as number[], destroyed: [] as number[], deferred: [] as number[], unavailable: false };
  for (const profileName of ["standard", "enhanced"] as const) {
    let profile: VastProfileConfig;
    try {
      profile = profileConfig(profileName);
    } catch {
      continue;
    }
    if (vastStandbyEnabled(profileName)) continue;
    // Suspending native autoscaling is itself a lifecycle mutation. A profile
    // being qualified or recovered must remain untouched by idle cleanup.
    if (!await profileMaintenanceReleased(profileName)) { result.unavailable = true; continue; }
    await updateEndpoint(profile, { max_workers: 0, cold_workers: 0, endpoint_state: "suspended" });
    const parked = await parkVastModelInstances(profileName, profile.workerLabelPrefix);
    result.retained.push(...parked.retained);
    result.destroyed.push(...parked.destroyed);
    result.deferred.push(...parked.deferred);
    result.unavailable ||= parked.unavailable === true;
  }
  return result;
}

async function fastDatacenterOffer(profile: VastProfileConfig, excludedMachines?: ReadonlySet<number>): Promise<ManagedVastChoice | undefined> {
  return dedicatedGpuQuote(profile.profile, true, excludedMachines);
}

// Asks the router once for a ready worker. Passing back the router's request
// index keeps one pending request alive across polls instead of adding load
// (and more workers) on every attempt.
export async function routeVastWorker(profileName: RenderProfile, requestIndex: number, workerDemand = 1,
  jobMode: "ref2va" | "fl2va" = "ref2va", fast = false) {
  const profile = profileConfig(profileName);
  if (fast || requiresModelVolume()) {
    if (process.env.CLIPWEAVE_WORKER_AUTH !== "true") throw new Error("Storage-backed workers require authenticated HTTPS.");
    const route = await routeManagedVolumeWorker(fast ? { ...profile, activeMaxWorkers: 1 } : profile, Math.max(1, workerDemand),
      (inventory, excludedMachines) => fast ? fastDatacenterOffer(profile, excludedMachines)
        : selectRecruitmentCapacity(profile, Math.max(1, workerDemand), inventory, excludedMachines),
      { jobMode, fast }).catch(error => {
        preferenceChecks.delete(`${profile.endpointId}:${Math.max(1, workerDemand)}`);
        throw error;
      });
    if (["offer_unavailable", "worker_launch_failed", "worker_launch_retry_limit"].includes(route.diagnostic ?? "")) preferenceChecks.delete(`${profile.endpointId}:${Math.max(1, workerDemand)}`);
    if (route.worker) observeVolumePrices([route.worker]);
    return { key: "", grant: route.worker && route.directUrl
      ? { direct_url: route.directUrl, managed_volume: true, supportsAttemptFencing: route.workerCapabilities?.includes("attempt_fencing") === true } as RouteGrant : null,
      requestIndex: 0, diagnostic: route.diagnostic ? { reason: route.diagnostic } : null,
      worker: route.worker ? workerDetails(route.worker) : null };
  }
  // Refresh the offer before endpointKey can wake cold-worker recruitment.
  if (workerDemand > 0) await selectRecruitmentCapacity(profile, workerDemand);
  const key = await endpointKey(profile, workerDemand);
  const direct = process.env.CLIPWEAVE_WORKER_AUTH === "true";
  const grant = await jsonRequest(VAST_ROUTER, key, {
    endpoint: profile.endpointName, api_key: key, cost: 100,
    request_idx: requestIndex, replay_timeout: 60,
  }) as RouteGrant;
  const nextIndex = Number(grant.request_idx) || requestIndex;
  let diagnostic: { reason: string; instance_id?: number; code?: string; http_status?: number } = {
    reason: "provider_not_ready",
  };
  const ready = typeof grant.url === "string" && /^https?:\/\//.test(grant.url) && typeof grant.signature === "string";
  if (direct && ready && !hasTrackedRequest(grant)) diagnostic = { reason: "untracked_provider_grant" };
  if (direct && ready && hasTrackedRequest(grant)) {
    diagnostic = { reason: "routed_instance_unmatched" };
    // TLS/token auth still authorizes submission. The real router task must
    // also reach the capacity session, or Vast can regard a live render as
    // idle and stop it after the idle timeout.
    const routed = new URL(grant.url!);
    const quarantined = await quarantinedVastWorkerIds(profile.profile);
    for (const worker of await endpointInstances(profile)) {
      if (worker.actual_status !== "running" || worker.intended_status === "stopped") continue;
      if (quarantined.has(Number(worker.id))) { diagnostic = { reason: "worker_recovering", instance_id: Number(worker.id) }; continue; }
      const ports = (worker.ports ?? {}) as Record<string, { HostPort?: string }[]>;
      const port = ports["18290/tcp"]?.[0]?.HostPort;
      const capacityPort = ports["3000/tcp"]?.[0]?.HostPort;
      const ip = String(worker.public_ipaddr ?? "");
      if (!port || !capacityPort || !ip) continue;
      if (routed.hostname !== ip || routed.port !== capacityPort) continue;
      const directUrl = `https://${ip}:${port}`;
      try {
        const health = await clipweaveWorkerRequest(`${directUrl}/clipweave/health`);
        if (health.recovering === true || health.ready !== true || health.busy !== false || health.profile !== profile.profile || health.protocol !== 1) {
          diagnostic = { reason: health.recovering === true ? "worker_recovering" : health.ready !== true ? "worker_unresponsive" : health.busy !== false ? "worker_busy" :
            health.profile !== profile.profile ? "worker_profile_mismatch" : "worker_protocol_mismatch", instance_id: Number(worker.id) };
          continue;
        }
        observeVolumePrices([worker]);
        return { key, grant: { ...grant, direct_url: directUrl, supportsAttemptFencing: Array.isArray(health.capabilities) && health.capabilities.includes("attempt_fencing") }, requestIndex: nextIndex, diagnostic: null,
          worker: workerDetails(worker) };
      } catch (error) {
        // Keep credential-free evidence instead of silently labelling every failure "preparing".
        const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
        const message = error instanceof Error ? error.message : "";
        const status = /worker request failed \((\d{3})\)/.exec(message);
        diagnostic = { reason: message === "Weavemotion worker authentication is not configured." ? "worker_auth_not_configured" : "worker_health_failed",
          instance_id: Number(worker.id), ...(/^[A-Z0-9_]{1,60}$/.test(code) ? { code } : {}),
          ...(status ? { http_status: Number(status[1]) } : {}) };
      }
    }
  }
  if (direct) return { key, grant: null, requestIndex: nextIndex, diagnostic, worker: null };
  return { key, grant: ready ? grant : null, requestIndex: nextIndex, diagnostic: ready ? null : diagnostic, worker: null };
}

// Borrow only already-running Enhanced capacity. Never boot the larger pool
// for a Standard request, and never send an Enhanced request to Standard.
export async function routeVastJobWorker(profileName: RenderProfile, requestIndex: number, fallbackRequestIndex = 0, workerDemand = 1, existingOnly = false,
  jobMode: "ref2va" | "fl2va" = "ref2va", fast = false) {
  const canRoute = !existingOnly || (await endpointInstances(profileConfig(profileName)))
    .some(worker => worker.actual_status === "running" && worker.intended_status !== "stopped");
  const primary = canRoute ? await routeVastWorker(profileName, requestIndex, existingOnly ? 0 : workerDemand, jobMode, fast)
    : { key: "", grant: null, requestIndex, diagnostic: { reason: "existing_capacity_not_ready" }, worker: null };
  if (fast || primary.grant || profileName === "enhanced" || process.env.VAST_BF16_ACCEPTS_STANDARD !== "true" ||
      !isRenderProfileConfigured("enhanced"))
    return { ...primary, workerProfile: profileName, fallbackRequestIndex: 0 };
  try {
    const workers = await endpointInstances(profileConfig("enhanced"));
    if (!workers.some(worker => worker.actual_status === "running" && worker.intended_status !== "stopped"))
      return { ...primary, workerProfile: profileName, fallbackRequestIndex: 0 };
    const fallback = await routeVastWorker("enhanced", fallbackRequestIndex, 0, jobMode);
    return {
      ...primary,
      ...(fallback.grant ? { key: fallback.key, grant: fallback.grant, worker: fallback.worker } : {}),
      workerProfile: fallback.grant ? "enhanced" as const : profileName,
      fallbackRequestIndex: fallback.requestIndex,
    };
  } catch {
    return { ...primary, workerProfile: profileName, fallbackRequestIndex: 0 };
  }
}

async function closeSession(session: VastSession, key: string) {
  try {
    await jsonRequest(new URL("/session/end", session.url).toString(), key, {
      session_id: session.id, session_auth: session.auth_data,
    }, 10000);
  } catch { /* A session also expires automatically if its worker disappears. */ }
}

// Starts the render on the routed worker and returns the provider job id.
export async function startVastRender(key: string, grant: RouteGrant, input: Record<string, unknown>) {
  if (process.env.CLIPWEAVE_WORKER_AUTH === "true") {
    if (!grant.direct_url) throw new Error("Authenticated Weavemotion worker is unavailable.");
    if (grant.managed_volume !== true && !hasTrackedRequest(grant)) throw new Error("Vast has not assigned a tracked render task.");
    const { direct_url: directUrl, ...capacityGrant } = grant;
    // Local capability negotiation is not part of Vast's signed routing task.
    delete capacityGrant.supportsAttemptFencing;
    delete capacityGrant.managed_volume;
    const accepted = await clipweaveWorkerRequest(`${directUrl}/clipweave/generate`, {
      input, ...(grant.managed_volume === true ? {} : { capacity_grant: capacityGrant }),
    });
    const delivery = input.delivery as { job_id?: string } | undefined;
    if (accepted.accepted !== true || accepted.job_id !== delivery?.job_id) throw new Error("Worker did not accept this render.");
    return `vast:direct:${accepted.job_id}`;
  }
  const url = grant.url!;
  const created = await jsonRequest(new URL("/session/create", url).toString(), key, {
    auth_data: grant, session_id: null,
    payload: { lifetime: 1800, on_close_route: null, on_close_payload: null },
  });
  const response = (created.response && typeof created.response === "object"
    ? created.response : created) as Record<string, unknown>;
  if (typeof response.session_id !== "string" || !response.session_id)
    throw new Error("Vast did not create a render session.");
  const session: VastSession = { id: response.session_id, auth_data: grant, url };
  try {
    const accepted = await jsonRequest(new URL("/generate/async", url).toString(), key, {
      auth_data: grant, session_id: session.id,
      payload: { input, session: { id: session.id, auth_data: grant } },
    }, 30000);
    if (accepted.accepted !== true) throw new Error("Vast did not accept the render.");
    return `vast:${session.id}`;
  } catch (error) {
    await closeSession(session, key);
    throw error;
  }
}

export type VastWorkerDetails = {
  instance_id: number; machine_id: number | null; gpu_name: string | null;
  gpu_ram_gb: number | null; cpu_ram_gb: number | null; tflops: number | null;
  reliability: number | null; location: string | null; dollars_per_hour: number | null;
  allocated_at_ms?: number;
};

function workerDetails(instance: Record<string, unknown>): VastWorkerDetails {
  const number = (value: unknown, scale = 1) => Number.isFinite(Number(value)) && Number(value) > 0
    ? Math.round(Number(value) / scale * 100) / 100 : null;
  const start = Number(instance.start_date);
  return {
    instance_id: Number(instance.id), machine_id: number(instance.machine_id),
    gpu_name: typeof instance.gpu_name === "string" ? instance.gpu_name : null,
    gpu_ram_gb: number(instance.gpu_ram ?? instance.gpu_totalram, 1024),
    cpu_ram_gb: number(instance.cpu_ram, 1024),
    tflops: number(instance.total_flops),
    reliability: number(instance.reliability2 ?? instance.reliability),
    location: typeof instance.geolocation === "string" ? instance.geolocation : null,
    dollars_per_hour: number(instance.dph_total),
    ...(Number.isFinite(start) && start > 0 ? { allocated_at_ms: start < 1e11 ? start * 1000 : start } : {}),
  };
}

async function readAccountInstances() {
  const instances: Record<string, unknown>[] = [], ids = new Set<number>(), tokens = new Set<string>();
  let after: string | undefined;
  for (let page = 0; page < 100; page += 1) {
    const url = new URL("https://console.vast.ai/api/v1/instances/");
    url.searchParams.set("limit", "25");
    url.searchParams.set("order_by", JSON.stringify([{ col: "id", dir: "asc" }]));
    url.searchParams.set("select_cols", JSON.stringify(["*"]));
    if (after) url.searchParams.set("after_token", after);
    const data = await jsonRequest(url.toString(), accountKey());
    if (!Array.isArray(data.instances)) throw new Error("Vast instance listing unavailable.");
    for (const raw of data.instances) {
      if (!raw || typeof raw !== "object" || !Number.isInteger(Number(raw.id)) || Number(raw.id) <= 0 || ids.has(Number(raw.id)))
        throw new Error("Vast instance listing is malformed or changed during pagination.");
      ids.add(Number(raw.id)); instances.push(raw as Record<string, unknown>);
    }
    // Older one-page responses omit next_token. A full page without an explicit
    // cursor cannot prove that the owned contract list is complete.
    if (data.next_token === null || (data.next_token === undefined && data.instances.length < 25)) {
      const total = data.total_instances ?? data.total;
      if (total !== undefined && (!Number.isInteger(Number(total)) || Number(total) < 0 || Number(total) > instances.length))
        throw new Error("Vast instance listing is incomplete.");
      return instances;
    }
    if (typeof data.next_token !== "string" || !data.next_token || tokens.has(data.next_token))
      throw new Error("Vast instance pagination is unavailable or repeated.");
    tokens.add(data.next_token); after = data.next_token;
  }
  throw new Error("Vast instance pagination exceeded its safety bound.");
}

// Every waiting render and the startup tracker poll this list; share it so the
// account's rate limit doesn't freeze startup progress on an old stage.
const accountInstances = coalescedRead(readAccountInstances, VAST_INSTANCE_LIST_TTL_MS);

async function endpointInstances(profile: VastProfileConfig) {
  const instances = await accountInstances();
  return instances.filter((instance) => String(instance.label ?? "").startsWith(profile.workerLabelPrefix));
}

export async function vastStartupWorkers(profileName: RenderProfile) {
  return endpointInstances(profileConfig(profileName));
}

// A successful provider lookup is required before treating a worker as lost.
// API outages and transient health failures must not refund a live render.
export async function assignedVastWorkerStopped(instanceId: number, jobId?: string): Promise<boolean> {
  const worker = (await accountInstances()).find(row => Number(row.id) === instanceId);
  if (worker && !["exited", "stopped", "destroyed"].includes(String(worker.actual_status))) return false;
  const detail = await jsonRequest(`${VAST_API}/instances/${instanceId}/`, accountKey());
  const instance = detail.instances as Record<string, unknown> | null;
  if (jobId && instance && process.env.CLIPWEAVE_WORKER_AUTH === "true") {
    const ports = instance.ports as Record<string, { HostPort?: string }[]> | undefined;
    const port = ports?.["18290/tcp"]?.[0]?.HostPort;
    if (port && instance.public_ipaddr) {
      try {
        const health = await clipweaveWorkerRequest(`https://${instance.public_ipaddr}:${port}/clipweave/health`);
        if (Array.isArray(health.active_job_ids) && health.active_job_ids.includes(jobId)) return false;
      } catch { /* Health outages are not additional stop evidence. */ }
    }
  }
  // Missing records and paginated lists are ambiguous, not proof of a stopped container.
  return !!instance && Number(instance.id) === instanceId &&
    ["exited", "stopped", "destroyed"].includes(String(instance.actual_status));
}

export async function vastStartupLogs(instanceId: number, daemonLogs = true): Promise<string | null> {
  const result = await jsonRequest(`${VAST_API}/instances/request_logs/${instanceId}/`, accountKey(),
    { tail: "5000", ...(daemonLogs ? { daemon_logs: "true" } : {}) }, 10000, "PUT");
  if (typeof result.result_url !== "string") return null;
  return fetchStartupLog(result.result_url);
}

export async function updateStartupHostExclusions(profileName: RenderProfile, blocked: number[], expired: number[]) {
  const profile = profileConfig(profileName);
  const result = await jsonRequest(`${VAST_API}/autojobs/`, accountKey());
  const groups = (Array.isArray(result.results) ? result.results : []) as Record<string, unknown>[];
  for (const group of groups.filter(row => Number(row.endpoint_id) === profile.endpointId)) {
    const query = structuredClone(group.search_query) as Record<string, Record<string, unknown>>;
    if (!query || typeof query !== "object") throw new Error("Vast worker-group filters unavailable.");
    const machine = query.machine_id ?? {};
    const current = Array.isArray(machine.notin) ? machine.notin.map(Number) : [];
    const next = [...new Set([...current.filter(id => !expired.includes(id)), ...blocked])];
    let launchArgs = group.launch_args ?? null;
    // Do not require recruitment to use the very machine we just excluded.
    if (next.includes(Number(machine.eq)) && !(requiresModelVolume() && vastModelVolumeMount(group.launch_args))) {
      // The volume survives, but future workers on a fallback host must have
      // their own full-size model disk and must never inherit this mount.
      launchArgs = vastModelVolumeLaunchArgs(launchArgs, null,
        Math.max(Number(query.disk_space?.gte ?? 0), profileName === "standard" ? 80 : 150));
      if (vastModelVolumeMount(group.launch_args)) query.disk_space = { ...query.disk_space,
        gte: Math.max(Number(query.disk_space?.gte ?? 0), profileName === "standard" ? 80 : 150) };
      delete machine.eq;
    }
    if (next.length) query.machine_id = { ...machine, notin: next };
    else { delete machine.notin; if (Object.keys(machine).length) query.machine_id = machine; else delete query.machine_id; }
    const updated = await jsonRequest(`${VAST_API}/autojobs/${Number(group.id)}/`, accountKey(), {
      client_id: "me", autojob_id: group.id, template_hash: group.template_hash, template_id: group.template_id,
      endpoint_name: profile.endpointName, endpoint_id: profile.endpointId, gpu_ram: group.gpu_ram,
      launch_args: launchArgs, search_params: vastSearchParams(query),
    }, 15000, "PUT");
    if (updated.success === false) throw new Error("Vast rejected the startup host exclusion.");
  }
  if (!groups.some(row => Number(row.endpoint_id) === profile.endpointId)) throw new Error("Vast worker group unavailable.");
}

export async function replaceLoadingVastWorker(profileName: RenderProfile, instanceId: number, stopCapacity = false,
  allowed?: () => Promise<boolean>, beforeDelete?: () => Promise<void>) {
  // Recheck immediately before deletion. A worker that finished starting must
  // never be destroyed by a stale observation from another invocation.
  const profile = profileConfig(profileName);
  const workers = await endpointInstances(profile);
  const worker = workers.find(row => Number(row.id) === instanceId);
  if (!worker) return await demandWorkerDetail(instanceId) === null ? "gone" : "protected";
  if (!replaceableVastStartup(worker)) return "protected";
  if (allowed && !await allowed()) return "protected";
  if (stopCapacity && !workers.some(row => row.actual_status === "running"))
    await updateEndpoint(profile, { max_workers: 0, cold_workers: 0 });
  await logVastWorkerEvent({ event: "startup_replacement_requested", profile: profileName, instance_id: instanceId });
  // Listings and audit writes may race a successful startup or job assignment.
  // Require the individual contract and the final admission check to agree.
  const latest = await demandWorkerDetail(instanceId);
  if (!latest || positiveId(latest.id) !== instanceId || !replaceableVastStartup(latest) ||
      typeof latest.label !== "string" || !latest.label.startsWith(profile.workerLabelPrefix) ||
      (worker.machine_id !== undefined && latest.machine_id !== worker.machine_id) ||
      (allowed && !await allowed())) return "protected";
  if (beforeDelete) await beforeDelete();
  if (allowed && !await allowed()) return "protected";
  const result = await jsonRequest(`${VAST_API}/instances/${instanceId}/`, accountKey(), undefined, 15000, "DELETE");
  if (result.success === false) throw new Error("Vast could not remove the stalled startup worker.");
  await logVastWorkerEvent({ event: "worker_removal_requested", profile: profileName, instance_id: instanceId,
    details: { purpose: "startup_failure" } });
  return "replaced";
}

// Only recover this profile's existing capacity; never rent a second manual worker.
export async function recoverVastCapacity(profileName: RenderProfile, workerDemand = 1) {
  const profile = profileConfig(profileName);
  const workers = await endpointInstances(profile);
  const busy = workers.some(worker =>
    String(worker.intended_status) === "running" ||
    ["running", "loading", "creating", "initializing", "scheduling"].includes(String(worker.actual_status)));
  if (busy) return "already_starting";
  const stopped = workers.find(worker =>
    ["exited", "stopped"].includes(String(worker.actual_status)) && worker.rentable !== false);
  if (stopped) {
    const response = await jsonRequest(`${VAST_API}/instances/${Number(stopped.id)}/`, accountKey(),
      { state: "running" }, 15000, "PUT");
    if (response.success === false) throw new Error("Vast could not resume the stopped GPU.");
    return "resuming";
  }
  await selectRecruitmentCapacity(profile, workerDemand);
  await endpointKey(profile, workerDemand);
  return "requesting_capacity";
}

// Only real submitted demand uses these helpers. Provider availability hints
// (including rentable) cannot establish whether an owned cold GPU can resume.
function stoppedDemandWorker(worker: Record<string, unknown>, profile: VastProfileConfig, instanceId: number, machineId?: number) {
  return positiveId(worker.id) === instanceId && positiveId(worker.machine_id) !== null &&
    (machineId === undefined || worker.machine_id === machineId) &&
    typeof worker.label === "string" && worker.label.startsWith(profile.workerLabelPrefix) &&
    ["exited", "stopped", "scheduling"].includes(String(worker.actual_status)) &&
    (worker.cur_state === undefined || ["exited", "stopped", "scheduling"].includes(String(worker.cur_state)));
}

// An absent list row is not disappearance proof. Preserve uncertain/malformed
// responses and accept only the provider's explicit null-contract response.
async function demandWorkerDetail(instanceId: number): Promise<Record<string, unknown> | null | undefined> {
  try {
    const result = await jsonRequest(`${VAST_API}/instances/${instanceId}/`, accountKey());
    if (result.success !== undefined && result.success !== true) return undefined;
    const field = ["instances", "instance"].find(key => Object.hasOwn(result, key));
    if (!field) return undefined;
    const raw = result[field];
    if (raw === null && Object.keys(result).every(key => key === field || key === "success")) return null;
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : undefined;
  } catch { return undefined; }
}

export async function resumeStoppedVastWorker(profileName: RenderProfile, instanceId: number, allowed?: () => Promise<boolean>) {
  if (!positiveId(instanceId)) return "protected";
  const profile = profileConfig(profileName);
  const worker = (await endpointInstances(profile)).find(row => Number(row.id) === instanceId);
  if (!worker) return "gone";
  if (!stoppedDemandWorker(worker, profile, instanceId)) return "protected";
  if (allowed && !await allowed()) return "protected";
  const response = await jsonRequest(`${VAST_API}/instances/${instanceId}/`, accountKey(), { state: "running" }, 15000, "PUT");
  if (response.success === false) throw new Error("Vast could not resume the stopped GPU.");
  return "resuming";
}

export async function replaceFailedVastResume(
  profileName: RenderProfile, instanceId: number, allowed: () => Promise<boolean>, beforeDelete?: () => Promise<void>,
): Promise<"replaced" | "gone" | "protected"> {
  if (!positiveId(instanceId)) return "protected";
  const profile = profileConfig(profileName);
  const worker = (await endpointInstances(profile)).find(row => Number(row.id) === instanceId);
  if (!worker) return (await demandWorkerDetail(instanceId)) === null ? "gone" : "protected";
  if (!stoppedDemandWorker(worker, profile, instanceId) || !await allowed()) return "protected";
  const machineId = positiveId(worker.machine_id)!;
  await logVastWorkerEvent({ event: "startup_replacement_requested", profile: profileName, instance_id: instanceId,
    details: { purpose: "failed_demand_resume" } });
  // Logging and the provider lookup can take time; repeat admission/lease checks
  // immediately before deletion. Loading/running workers are never candidates.
  const latest = (await endpointInstances(profile)).find(row => Number(row.id) === instanceId);
  if (!latest) return (await demandWorkerDetail(instanceId)) === null ? "gone" : "protected";
  if (!stoppedDemandWorker(latest, profile, instanceId, machineId)) return "protected";
  const detail = await demandWorkerDetail(instanceId);
  if (detail === null) return "gone";
  if (!detail || !stoppedDemandWorker(detail, profile, instanceId, machineId) || !await allowed()) return "protected";
  // The caller persists its may-have-started marker here. A failed durable
  // write, lost lease or newly assigned render must veto the destructive call.
  if (beforeDelete) await beforeDelete();
  if (!await allowed()) return "protected";
  const result = await jsonRequest(`${VAST_API}/instances/${instanceId}/`, accountKey(), undefined, 15000, "DELETE");
  if (result.success === false) throw new Error("Vast could not remove the unresumable GPU.");
  await logVastWorkerEvent({ event: "worker_removal_requested", profile: profileName, instance_id: instanceId,
    details: { purpose: "failed_demand_resume" } });
  return "replaced";
}

// The routed worker's hardware and full hourly price (GPU plus disk), found by
// matching the worker URL to one of this endpoint's instances. Null if unknown.
export async function vastWorkerFor(profileName: RenderProfile, workerUrl: string): Promise<VastWorkerDetails | null> {
  try {
    const profile = profileConfig(profileName);
    const target = new URL(workerUrl);
    const match = (await endpointInstances(profile)).find((instance) => {
      if (String(instance.public_ipaddr ?? "").trim() !== target.hostname) return false;
      const ports = (instance.ports ?? {}) as Record<string, { HostPort?: string }[]>;
      return Object.values(ports).flat().some((port) => String(port?.HostPort) === target.port);
    });
    return match ? workerDetails(match) : null;
  } catch {
    return null;
  }
}

export type VastMarketSnapshot = {
  checked_at: string; offers_available: number; cheapest_dollars_per_hour: number | null;
  gpu_types: Record<string, number>; workers_running: number; workers_stopped: number;
};

// How many marketplace machines match this endpoint's worker filter right now,
// and whether the endpoint already has a worker, taken when a render queues.
export async function vastMarketSnapshot(profileName: RenderProfile): Promise<VastMarketSnapshot | null> {
  try {
    const profile = profileConfig(profileName);
    const key = accountKey();
    const groups = await jsonRequest(`${VAST_API}/workergroups/`, key, undefined, 8000);
    const group = (Array.isArray(groups.results) ? groups.results as Record<string, unknown>[] : [])
      .find((row) => Number(row.endpoint_id) === profile.endpointId);
    const filter = (group?.search_query ?? {}) as Record<string, Record<string, unknown>>;
    applyRenderHostLimits(filter, profileName);
    const query = { ...filter, order: [["dph_total", "asc"]], limit: 500, type: "on-demand" };
    const [bundles, workers] = await Promise.all([
      jsonRequest(`${VAST_API}/bundles/?q=${encodeURIComponent(JSON.stringify(query))}`, key, undefined, 8000),
      endpointInstances(profile),
    ]);
    // The marketplace search does not always apply the price cap itself.
    const cap = Number(filter.dph_total?.lte);
    const offers = (Array.isArray(bundles.offers) ? bundles.offers as Record<string, unknown>[] : [])
      .filter((offer) => !Number.isFinite(cap) || Number(offer.dph_total) <= cap);
    const gpuTypes: Record<string, number> = {};
    for (const offer of offers) gpuTypes[String(offer.gpu_name)] = (gpuTypes[String(offer.gpu_name)] ?? 0) + 1;
    const status = (instance: Record<string, unknown>) => String(instance.actual_status ?? "");
    return {
      checked_at: new Date().toISOString(), offers_available: offers.length,
      cheapest_dollars_per_hour: offers.length ? Number(offers[0].dph_total) : null, gpu_types: gpuTypes,
      workers_running: workers.filter((instance) => status(instance) === "running").length,
      workers_stopped: workers.filter((instance) => ["exited", "stopped"].includes(status(instance))).length,
    };
  } catch {
    return null;
  }
}

// Called only by the leased standby supervisor. Native cold_workers retains disk
// across inactivity; no timer, manual rental or synthetic render is needed.
export async function ensureVastStandbyCapacity(preparing = false) {
  if (!vastStandbyEnabled()) return;
  const profile = profileConfig("standard");
  await selectRecruitmentCapacity(profile);
  await endpointKey(profile, 1);
  await setVastStandbyPreparation(preparing);
}

// Keep the load floor at zero even while preparing. A lost cron invocation must
// never leave a permanent paid GPU floor behind; preparation has a 90-minute cap.
export async function setVastStandbyPreparation(preparing: boolean) {
  const profile = profileConfig("standard");
  const result = await jsonRequest(`${VAST_API}/endptjobs/${profile.endpointId}/`, accountKey(), {
    min_load: 0, cold_workers: vastStandbyEnabled() ? 1 : 0,
    inactivity_timeout: preparing && vastStandbyEnabled() ? VAST_STARTUP_TIMEOUT_MS / 1000 : WARM_SECONDS,
  }, 15000, "PUT");
  if (result.success === false) throw new Error("Vast could not update standby startup protection.");
}

export async function probeVastStandby(worker: Record<string, unknown>) {
  const ports = worker.ports as Record<string, { HostPort?: string }[]> | undefined;
  const port = ports?.["18290/tcp"]?.[0]?.HostPort;
  if (!port || !worker.public_ipaddr) throw new Error("Worker health address unavailable.");
  return clipweaveWorkerRequest(`https://${worker.public_ipaddr}:${port}/clipweave/health`);
}

export async function resumeVastStandby(instanceId: number) {
  const result = await jsonRequest(`${VAST_API}/instances/${instanceId}/`, accountKey(), { state: "running" }, 15000, "PUT");
  if (result.success === false) throw new Error("Vast could not resume standby.");
}

export async function removeVastStandby(instanceId: number) {
  if (!await profileMaintenanceReleased("standard")) return "protected";
  // Missing/ambiguous provider results must never be interpreted as permission.
  const workers = await endpointInstances(profileConfig("standard"));
  const worker = workers.find(row => Number(row.id) === instanceId);
  if (!worker) return "gone";
  if (worker.actual_status === "running") {
    const health = await probeVastStandby(worker).catch(() => null);
    // Without authenticated confirmation of idleness, preserve a running worker.
    if (!health || health.busy !== false || !Array.isArray(health.active_job_ids) || health.active_job_ids.length)
      return "protected";
  } else if (!["stopped", "exited"].includes(String(worker.actual_status))) return "protected";
  await logVastWorkerEvent({ event: "worker_removal_intent", instance_id: instanceId });
  if (!await profileMaintenanceReleased("standard")) return "protected";
  const result = await jsonRequest(`${VAST_API}/instances/${instanceId}/`, accountKey(), undefined, 15000, "DELETE");
  if (result.success === false) throw new Error("Vast could not replace standby.");
  await logVastWorkerEvent({ event: "worker_removed", instance_id: instanceId });
  return "removed";
}

// A passive unavailable-GPU replacement must never take the broader cleanup
// path, which permits removing a running idle worker. The leased caller also
// revalidates exact-GPU marketplace evidence and render admission in `allowed`.
export async function replaceUnavailableVastStandby(
  instanceId: number, allowed: () => Promise<boolean>, expected?: VastGpuIdentity, beforeDelete?: () => Promise<void | boolean>,
): Promise<"removed" | "gone" | "protected"> {
  if (!positiveId(instanceId) || !await allowed()) return "protected";
  const expectedIds = expected ? normalizeGpuIds(expected.gpuIds) : null;
  if (expected && (expected.instanceId !== instanceId || !positiveId(expected.machineId) || !expectedIds)) return "protected";
  const matches = (worker: Record<string, unknown>) => {
    if (!vastWorkerIsStopped(worker)) return false;
    if (!expected) return true;
    if (Number(worker.machine_id) !== expected.machineId || worker.num_gpus !== expectedIds!.length) return false;
    // Inferred identities often have no direct GPU IDs. The caller's fresh
    // exact-offer check proves those; contradictory direct IDs always veto.
    if (worker.gpu_ids !== undefined && worker.gpu_ids !== null) {
      const actual = normalizeGpuIds(worker.gpu_ids);
      if (!actual || actual.length !== expectedIds!.length || actual.some((id, index) => id !== expectedIds![index])) return false;
    }
    return true;
  };
  const profile = profileConfig("standard");
  const worker = (await endpointInstances(profile)).find(row => Number(row.id) === instanceId);
  if (!worker) return "gone";
  if (!matches(worker) || !await allowed()) return "protected";
  await logVastWorkerEvent({ event: "worker_removal_intent", instance_id: instanceId,
    details: { purpose: "unavailable_gpu", identity: expected ?? null } });
  // Audit and marketplace checks can take time. Re-read provider state, then
  // recheck the lease/admission callback immediately before the deletion.
  const latest = (await endpointInstances(profile)).find(row => Number(row.id) === instanceId);
  if (!latest) return "gone";
  if (!matches(latest)) return "protected";
  if (beforeDelete) {
    if (!await allowed()) return "protected";
    if (await beforeDelete() === false) return "protected";
  }
  // Instance listings may lag a wake. The individual contract lookup must agree
  // immediately before the final admission check and destructive request.
  let detail: Record<string, unknown> | null = null;
  try {
    const result = await jsonRequest(`${VAST_API}/instances/${instanceId}/`, accountKey());
    const raw = result.instances;
    if (result.success !== false && raw && typeof raw === "object" && !Array.isArray(raw))
      detail = raw as Record<string, unknown>;
  } catch { return "protected"; }
  if (!detail || positiveId(detail.id) !== instanceId || !matches(detail) ||
      (detail.label !== undefined && detail.label !== null &&
        (typeof detail.label !== "string" || !detail.label.startsWith(profile.workerLabelPrefix))) || !await allowed())
    return "protected";
  const result = await jsonRequest(`${VAST_API}/instances/${instanceId}/`, accountKey(), undefined, 15000, "DELETE");
  if (result.success === false) throw new Error("Vast could not remove the unavailable standby GPU.");
  // DELETE acceptance may precede contract disappearance. The supervisor logs
  // worker_removed only after an individual lookup confirms that it is gone.
  await logVastWorkerEvent({ event: "worker_removal_requested", instance_id: instanceId,
    details: { purpose: "unavailable_gpu" } });
  return "removed";
}


export async function waitForResumedVastStandby(instanceId: number, allowed: () => Promise<boolean>) {
  return waitForStandbyReady({
    allowed, now: Date.now,
    pause: () => new Promise(resolve => setTimeout(resolve, 10_000)),
    observe: async () => {
      const worker = (await endpointInstances(profileConfig("standard"))).find(row => Number(row.id) === instanceId);
      if (!worker || worker.actual_status !== "running") return null;
      return probeVastStandby(worker).catch(() => null);
    },
  });
}

export async function sleepVastStandby(instanceId: number, allowed: () => Promise<boolean>) {
  const worker = (await endpointInstances(profileConfig("standard"))).find(row => Number(row.id) === instanceId);
  if (!worker || worker.actual_status !== "running") return "protected";
  return sleepCheckedStandby({
    health: () => probeVastStandby(worker), allowed,
    releasePreparation: () => setVastStandbyPreparation(false),
    recordIntent: () => logVastWorkerEvent({ event: "sleep_requested_intent", instance_id: instanceId }),
    stop: async () => {
      const result = await jsonRequest(`${VAST_API}/instances/${instanceId}/`, accountKey(), { state: "stopped" }, 15000, "PUT");
      if (result.success === false) throw new Error("Vast could not put standby to sleep.");
    },
    recordRequested: () => logVastWorkerEvent({ event: "sleep_requested", instance_id: instanceId }),
  });
}

// A rental quote only reads marketplace and volume inventory. Store it server-side
// so a browser cannot substitute another host, launch template, volume or rate.
export async function dedicatedGpuQuote(profileName: RenderProfile, fast: boolean, excludedMachines?: ReadonlySet<number>): Promise<ManagedVastChoice | undefined> {
  const profile = profileConfig(profileName);
  const [groups, storage, history] = await Promise.all([
    jsonRequest(`${VAST_API}/autojobs/`, accountKey()), loadVastModelVolumes(profileName), loadVastHostHistory(profileName, Date.now()),
  ]);
  const group = (Array.isArray(groups.results) ? groups.results : []).find(row => Number(row.endpoint_id) === profile.endpointId);
  if (!group?.search_query || !group.template_hash) return;
  const base = structuredClone(group.search_query);
  const excluded = [...(base.machine_id?.notin ?? []).map(Number), ...(excludedMachines ?? [])];
  Object.assign(base, workerQualityFilters(base));
  const cap = fast ? FAST_GPU_HOURLY_CAP : RENDER_GPU_HOURLY_CAP_USD;
  applyRenderHostLimits(base, profileName);
  base.dph_total = { lte: cap };
  const datacenterOnly = fast || (profileName !== "standard" && renderDatacenterOnly());
  if (datacenterOnly) base.datacenter = { eq: true };
  delete base.verified;
  const temporaryDisk = Math.max(vastTemporaryDiskGb(profileName), Number(base.disk_space?.gte) || 0);
  // Full-model caches first (40 GB container), then software-only caches
  // (full temporary disk for models), then plain temporary disk.
  for (const pass of ["models", "runtime", "temporary"] as const) {
    const cached = new Map(storage.volumes.filter(volume => pass === "runtime" ? isRuntimeVolume(volume) : pass === "models" && !isRuntimeVolume(volume))
      .map(volume => [volume.machineId, volume]));
    const useVolume = pass !== "temporary";
    if (useVolume && !cached.size) continue;
    const disk = pass === "models" ? VAST_MODEL_CONTAINER_GB : temporaryDisk;
    const query = { ...base, machine_id: { notin: excluded, ...(useVolume ? { in: [...cached.keys()] } : {}) },
      disk_space: { ...base.disk_space, gte: disk }, allocated_storage: disk, rented: { eq: false }, rentable: { eq: true },
      type: "on-demand", order: [[fast ? "inet_down" : "dph_total", fast ? "desc" : "asc"]], limit: 500 };
    const result = await jsonRequest(`${VAST_API}/bundles/?q=${encodeURIComponent(JSON.stringify(query))}`, accountKey());
    if (!Array.isArray(result.offers)) throw new Error("GPU offers are unavailable.");
    const eligible = result.offers.filter((offer: Record<string, unknown>) =>
      Number(offer.dph_total) <= cap && !excluded.includes(Number(offer.machine_id)) &&
      (!datacenterOnly || isDatacenterOffer(offer)) && (!useVolume || cached.has(Number(offer.machine_id))));
    observeVolumePrices(eligible);
    const ranked = rankVastOffers(eligible, history.history, { now: Date.now(), modelBytes: 0, diskGb: disk,
      nonDatacenterOnly: profileName === "standard", costFirst: profileName === "standard" });
    const healthy = ranked.filter(row => !row.unresolvedStartupFailure);
    const selected = fast ? healthy.sort((a,b)=>Number(b.offer.inet_down ?? 0)-Number(a.offer.inet_down ?? 0))[0] : healthy[0];
    if (selected) return { offer: selected.offer, startupMedianMs:selected.coldStartMedianMs, templateHash: group.template_hash, groupId: Number(group.id), searchQuery: query,
      volume: useVolume ? cached.get(selected.machineId)! : null, temporaryDiskGb: pass === "models" ? undefined : disk };
  }
}

export async function routeDedicatedGpu(rental: {id: string; profile: RenderProfile; choice: ManagedVastChoice}, jobMode: "ref2va" | "fl2va") {
  const profile = { ...profileConfig(rental.profile), workerLabelPrefix: `clipweave-rental:${rental.id}:`, activeMaxWorkers: 1 };
  const route = await routeManagedVolumeWorker(profile, 1, async (_workers, excluded) => {
    const choice=rental.choice;
    const machine=Number(choice.offer.machine_id);
    if(excluded?.has(machine))return;
    if(choice.volume || !vastModelVolumesEnabled()) return choice;
    // A quote never buys disk. Recheck GPU availability after confirmation,
    // then use the ordinary storage budget lease for a new persistent cache.
    const query={...choice.searchQuery,machine_id:{eq:machine},limit:100};
    const current=await jsonRequest(`${VAST_API}/bundles/?q=${encodeURIComponent(JSON.stringify(query))}`,accountKey());
    if(!Array.isArray(current.offers) || !current.offers.some((offer:Record<string,unknown>)=>
      Number(offer.machine_id)===machine && Number(offer.dph_total)>0 && Number(offer.dph_total)<=Number(choice.offer.dph_total))) return;
    const kind: VastStorageKind = vastRuntimeVolumesEnabled() ? "runtime" : "models";
    const storage=await prepareVastModelVolume(rental.profile,machine,true,kind);
    if(!storage.volume) return choice;
    return isRuntimeVolume(storage.volume) ? {...choice,volume:storage.volume} : {...choice,volume:storage.volume,temporaryDiskGb:undefined};
  }, { jobMode, rentalId: rental.id });
  if (route.worker) observeVolumePrices([route.worker]);
  return { key: "", requestIndex: 0, fallbackRequestIndex: 0, workerProfile: rental.profile,
    diagnostic: route.diagnostic ? {reason: route.diagnostic} : null,
    worker: route.worker ? workerDetails(route.worker) : null,
    grant: route.directUrl ? { direct_url: route.directUrl, managed_volume: true,
      supportsAttemptFencing: route.workerCapabilities?.includes("attempt_fencing") === true } as RouteGrant : null };
}

// An upgrade only yields to a shared worker that can accept work now.
// Inventory or a pending startup alone cannot establish readiness.
export async function sharedGpuReadyForUpgrade(profile: RenderProfile) {
  const route=await routeManagedVolumeWorker(profileConfig(profile),0,async()=>undefined,{existingOnly:true});
  return Boolean(route.directUrl && route.worker);
}
