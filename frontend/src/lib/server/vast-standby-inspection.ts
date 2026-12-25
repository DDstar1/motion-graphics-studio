import "server-only";
import {
  classifyVastAvailability, expectedVastModels, MODEL_INVENTORY_VERSION, parseVastModelListing,
  positiveId, providerHourlyPricing, safeVastResultUrl, VAST_MODEL_ROOT, vastWorkerIsStopped,
  type ExpectedVastModel, type VastAvailability, type VastGpuIdentity, type VastHourlyPricing, type VastModelInventory,
  type VastOwnedRentalSnapshot, type VastRecord,
} from "../vast-passive-inspection.ts";

export type { VastGpuIdentity, VastModelInventory, ExpectedVastModel } from "../vast-passive-inspection.ts";
export { MODEL_INVENTORY_VERSION } from "../vast-passive-inspection.ts";

const API = "https://console.vast.ai/api/v0";
const OFFER_LIMIT = 1000;
const OWNED_INSTANCE_PAGE_LIMIT = 25;
const OWNED_INSTANCE_MAX_PAGES = 4;
const MAX_LOG_BYTES = 1024 * 1024;
type Runtime = { fetcher?: typeof fetch; pause?: (ms: number) => Promise<void>; apiKey?: string };
function asRecord(value: unknown): VastRecord | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as VastRecord : null;
}
function keyFor(runtime: Runtime) {
  const key = (runtime.apiKey ?? process.env.VASTAI_API_KEY)?.trim();
  if (!key) throw new Error("vast_not_configured");
  return key;
}
async function request(path: string, runtime: Runtime, body?: unknown, version: "v0" | "v1" = "v0") {
  const response = await (runtime.fetcher ?? fetch)(`${version === "v0" ? API : "https://console.vast.ai/api/v1"}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${keyFor(runtime)}`, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000),
  });
  const data = asRecord(await response.json().catch(() => null));
  return { status: response.status, ok: response.ok && data !== null && data.success !== false, data };
}
function instanceRecord(data: VastRecord | null): VastRecord | null {
  return asRecord(data?.instances) ?? asRecord(data?.instance);
}

async function ownedRentalSnapshot(runtime: Runtime): Promise<VastOwnedRentalSnapshot> {
  const snapshot: VastOwnedRentalSnapshot = { instances: [], complete: false, scope: "same_account" };
  const ids = new Set<number>(), cursors = new Set<string>();
  let token: string | null = null, expectedTotal: number | null = null;
  try {
    for (let page = 0; page < OWNED_INSTANCE_MAX_PAGES; page++) {
      const query = new URLSearchParams({ limit: String(OWNED_INSTANCE_PAGE_LIMIT),
        order_by: JSON.stringify([{ col: "id", dir: "asc" }]), ...(token ? { after_token: token } : {}) });
      // No label/profile/status filters: another retained contract on this
      // machine must prevent a unique ownership inference.
      const response = await request(`/instances/?${query}`, runtime, undefined, "v1");
      if (!response.ok || !Array.isArray(response.data?.instances)) return snapshot;
      const total = response.data.total_instances;
      const pageCount = response.data.instances_found;
      if (typeof total !== "number" || !Number.isSafeInteger(total) || total < 0 ||
          (expectedTotal !== null && expectedTotal !== total) ||
          (pageCount !== undefined && pageCount !== response.data.instances.length) ||
          response.data.instances.length > OWNED_INSTANCE_PAGE_LIMIT) return snapshot;
      expectedTotal = total;
      for (const raw of response.data.instances) {
        const row = asRecord(raw), id = positiveId(row?.id);
        if (!row || !id || !positiveId(row.machine_id) || ids.has(id)) return snapshot;
        ids.add(id); snapshot.instances.push(row);
      }
      const next = response.data.next_token;
      if (next === null || next === false) {
        snapshot.complete = snapshot.instances.length === expectedTotal;
        return snapshot;
      }
      if (typeof next !== "string" || !next || next.length > 8192 || cursors.has(next) ||
          response.data.instances.length === 0 || snapshot.instances.length >= expectedTotal) return snapshot;
      cursors.add(next); token = next;
    }
  } catch { /* An incomplete account census cannot establish a unique owner. */ }
  return snapshot;
}
function ownershipFingerprint(snapshot: VastOwnedRentalSnapshot) {
  return JSON.stringify(snapshot.instances.map(row => [row.id, row.machine_id, row.num_gpus, row.gpu_frac,
    row.actual_status, row.intended_status, row.cur_state]).sort((a, b) => Number(a[0]) - Number(b[0])));
}

// A successful empty list is not sufficient evidence to replace a worker.
export async function confirmVastStandbyMissing(instanceId: number, runtime: Runtime = {}): Promise<boolean> {
  if (!positiveId(instanceId)) return false;
  try {
    const result = await request(`/instances/${instanceId}/`, runtime);
    if (result.status === 404 && result.data) {
      const error = typeof result.data.error === "string" ? result.data.error : "";
      const message = typeof result.data.msg === "string" ? result.data.msg : "";
      return ["instance_not_found", "no_such_instance", "invalid_instance_id"].includes(error) ||
        (error === "not_found" && /instance.*(?:not found|does not exist)|no such instance/i.test(message));
    }
    if (!result.ok || result.status !== 200 || !result.data) return false;
    // A real deleted contract returns HTTP 200 with only {instances:null};
    // success is absent. Accept that exact record shape, never a mixed error
    // payload or an empty/malformed listing as evidence of disappearance.
    const nullField = ["instances", "instance"].find(field => Object.hasOwn(result.data!, field) && result.data![field] === null);
    return !!nullField && (result.data.success === undefined || result.data.success === true) &&
      Object.keys(result.data).every(field => field === nullField || field === "success");
  } catch { return false; }
}

export type VastStandbyInspection = VastAvailability & { checkedAt: string;
  currentPricing: VastHourlyPricing | null; runningPricing: VastHourlyPricing | null; providerStatus: string | null };
export async function inspectVastStandby(worker: VastRecord, identity?: VastGpuIdentity, runtime: Runtime = {}): Promise<VastStandbyInspection> {
  const checkedAt = new Date().toISOString();
  const empty = { availability: "unknown" as const, reason: "provider_observation_failed", checkedAt,
    currentPricing: null, runningPricing: null, providerStatus: null };
  const id = positiveId(worker.id);
  if (!id) return { ...empty, reason: "worker_identity_missing" };
  try {
    // Snapshot one credential for the complete observation. Never combine a
    // public/other-account offer response with this account's ownership census.
    const observationRuntime = { ...runtime, apiKey: keyFor(runtime) };
    const details = await request(`/instances/${id}/`, observationRuntime);
    const fresh = instanceRecord(details.data);
    if (!details.ok || !fresh || fresh.id !== id) return empty;
    const pricing = { currentPricing: providerHourlyPricing(fresh.instance), runningPricing: providerHourlyPricing(fresh.search),
      providerStatus: typeof fresh.actual_status === "string" ? fresh.actual_status : null };
    const machineId = positiveId(fresh.machine_id);
    if (!machineId) return { ...empty, ...pricing, reason: "worker_identity_missing" };
    const needsOwnedCensus = fresh.num_gpus === 1 && (!identity || identity.binding === "own_rental_overlap");
    const before = needsOwnedCensus ? await ownedRentalSnapshot(observationRuntime) : undefined;
    const partialSingle = fresh.num_gpus === 1 && typeof fresh.gpu_frac === "number" && fresh.gpu_frac < 1;
    const query = {
      machine_id: { eq: machineId }, type: "on-demand", limit: OFFER_LIMIT,
      // Broad bundle searches may choose a different representative GPU for
      // each size. Ask for this one-GPU allocation explicitly on larger hosts.
      ...(partialSingle ? { num_gpus: { eq: 1 } } : {}),
      allocated_storage: typeof fresh.disk_space === "number" && fresh.disk_space > 0 ? fresh.disk_space : 80,
      verified: { in: [true, false] }, external: { in: [true, false] },
      rentable: { in: [true, false] }, rented: { eq: true },
    };
    // Bundling can select one representative even with num_gpus=1. Explicit
    // rentable partitions recover the available own-overlap row. A missing
    // unavailable row remains unknown; neither partition reserves capacity.
    const queries = partialSingle ? [
      { ...query, rentable: { eq: true } }, { ...query, rentable: { eq: false } },
    ] : [query];
    const responses = await Promise.all(queries.map(query => request("/bundles/", observationRuntime, query)));
    const offers: VastRecord[] = [], observations = new Set<string>();
    let complete = true;
    for (const response of responses) {
      if (!response.ok || !Array.isArray(response.data?.offers)) return { ...empty, ...pricing };
      const raw = response.data.offers;
      const rows = raw.map(asRecord).filter((offer): offer is VastRecord => offer !== null);
      const total = response.data.total;
      complete = complete && raw.length < OFFER_LIMIT && rows.length === raw.length &&
        response.data.truncated !== true && !response.data.next_token &&
        (total === undefined || (typeof total === "number" && total <= raw.length));
      for (const offer of rows) {
        const observation = JSON.stringify([offer.id, offer.machine_id, offer.num_gpus, offer.gpu_frac,
          offer.gpu_ids, offer.rented, offer.rentable]);
        if (!observations.has(observation)) { observations.add(observation); offers.push(offer); }
      }
    }
    const after = needsOwnedCensus ? await ownedRentalSnapshot(observationRuntime) : undefined;
    const owned = before && after ? { ...after, complete: before.complete && after.complete &&
      ownershipFingerprint(before) === ownershipFingerprint(after) } : undefined;
    return { ...classifyVastAvailability(fresh, offers, identity, complete, owned), ...pricing, checkedAt };
  } catch { return empty; }
}

async function limitedText(response: Response): Promise<string | null> {
  const contentLength = response.headers.get("content-length");
  if (contentLength && Number(contentLength) > MAX_LOG_BYTES) { await response.body?.cancel(); return null; }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0, output = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) return output + decoder.decode();
      bytes += chunk.value.byteLength;
      if (bytes > MAX_LOG_BYTES) { await reader.cancel(); return null; }
      output += decoder.decode(chunk.value, { stream: true });
    }
  } finally { reader.releaseLock(); }
}
async function commandResult(url: string, runtime: Runtime): Promise<string | null> {
  const fetcher = runtime.fetcher ?? fetch;
  const pause = runtime.pause ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      // Deliberately no provider Authorization header on a signed log URL.
      const response = await fetcher(url, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(4000) });
      if (response.ok) return await limitedText(response);
      await response.body?.cancel();
      if (![403, 404, 408, 429].includes(response.status) && response.status < 500) return null;
    } catch { /* Uploads and host results can be briefly unavailable. */ }
    if (attempt < 3) await pause([1000, 2000, 3000][attempt]);
  }
  return null;
}

export async function inspectVastCachedModels(
  worker: VastRecord, expected: ExpectedVastModel[] = expectedVastModels(), runtime: Runtime = {},
): Promise<VastModelInventory> {
  const inspectedAt = new Date().toISOString();
  const unknown = (reason: string, status: VastModelInventory["status"] = "unknown"): VastModelInventory => ({
    status, reason, files: [], missing: [], mismatched: [], expectedFiles: expected.length,
    inspectedAt, version: MODEL_INVENTORY_VERSION,
  });
  const id = positiveId(worker.id);
  if (!id) return unknown("worker_identity_missing");
  if (!vastWorkerIsStopped(worker)) return unknown("worker_not_stopped", "not_stopped");
  try {
    const before = await request(`/instances/${id}/`, runtime);
    const fresh = instanceRecord(before.data);
    if (!before.ok || !fresh || fresh.id !== id) return unknown("provider_observation_failed");
    if (!vastWorkerIsStopped(fresh)) return unknown("worker_not_stopped", "not_stopped");
    const response = await (runtime.fetcher ?? fetch)(`${API}/instances/command/${id}/`, {
      method: "PUT", headers: { Authorization: `Bearer ${keyFor(runtime)}`, "Content-Type": "application/json" },
      // This is a constrained filesystem inspection, never a container start.
      body: JSON.stringify({ command: `ls -lR ${VAST_MODEL_ROOT}` }),
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000),
    });
    const data = asRecord(await response.json().catch(() => null));
    if (!response.ok || data?.success === false) return unknown("listing_command_failed");
    const url = safeVastResultUrl(data?.result_url);
    if (!url) return unknown("listing_result_url_rejected");
    const output = await commandResult(url, runtime);
    if (output === null) return unknown("listing_result_unavailable");
    const after = await request(`/instances/${id}/`, runtime);
    const afterWorker = instanceRecord(after.data);
    if (!after.ok || !afterWorker || afterWorker.id !== id || !vastWorkerIsStopped(afterWorker))
      return unknown("worker_state_changed_or_unconfirmed");
    return parseVastModelListing(output, expected, inspectedAt,
      typeof data?.writeable_path === "string" ? data.writeable_path : undefined);
  } catch { return unknown("listing_inspection_failed"); }
}

export type VastChargeTotals = { totalUsd: number; gpuUsd: number; storageUsd: number; networkUsd: number };
export type VastInstanceCharges = VastChargeTotals & { instanceId: number; day: string };
export type VastChargeReconciliation = {
  complete: boolean; reason: string; pages: number; reportedAt: string;
  since: number; until: number; charges: VastInstanceCharges[]; totals: VastChargeTotals;
};
function zeroTotals(): VastChargeTotals { return { totalUsd: 0, gpuUsd: 0, storageUsd: 0, networkUsd: 0 }; }
function finiteAmount(value: unknown): value is number { return typeof value === "number" && Number.isFinite(value); }

// Vast groups the requested period per contract. Call once per UTC day so an
// admin daily snapshot never assigns a multi-day bill to one day.
export async function reconcileVastCharges(
  options: { since: number; until: number; instanceIds?: number[]; maxPages?: number }, runtime: Runtime = {},
): Promise<VastChargeReconciliation> {
  const { since, until } = options;
  const result: VastChargeReconciliation = { complete: false, reason: "billing_request_failed", pages: 0,
    reportedAt: new Date().toISOString(), since, until, charges: [], totals: zeroTotals() };
  if (!Number.isSafeInteger(since) || !Number.isSafeInteger(until) || since < 0 || until < since ||
      Math.floor(since / 86400) !== Math.floor(until / 86400)) {
    result.reason = "billing_range_must_be_one_utc_day"; return result;
  }
  if (options.instanceIds?.some(id => !positiveId(id))) { result.reason = "invalid_instance_filter"; return result; }
  const wanted = options.instanceIds ? new Set(options.instanceIds) : null;
  const day = new Date(since * 1000).toISOString().slice(0, 10);
  const byInstance = new Map<number, VastInstanceCharges>();
  const seenRows = new Set<string>(), seenTokens = new Set<string>();
  const maxPages = Math.min(10, Math.max(1, Math.floor(options.maxPages ?? 3) || 1));
  let token: string | null = null, malformed = false;
  try {
    for (let page = 0; page < maxPages; page++) {
      const query = new URLSearchParams({
        // The documented type filter returned zero rows for an account with
        // visible instance charges in live verification. Filter locally.
        select_filters: JSON.stringify({ day: { gte: since, lte: until } }),
        format: "table", latest_first: "true", limit: "500",
        ...(token ? { after_token: token } : {}),
      });
      const response = await request(`/charges/?${query}`, runtime);
      if (!response.ok || !Array.isArray(response.data?.results)) break;
      result.pages++;
      for (const raw of response.data.results) {
        const row = asRecord(raw);
        if (row && ["volume", "serverless"].includes(String(row.type))) continue;
        const match = typeof row?.source === "string" ? /^instance-([1-9]\d*)$/.exec(row.source) : null;
        const instanceId = match ? positiveId(Number(match[1])) : null;
        if (!row || !instanceId || row.type !== "instance") { malformed = true; continue; }
        if (wanted && !wanted.has(instanceId)) continue;
        const rowKey = `${row.source}:${row.start}:${row.end}`;
        if (seenRows.has(rowKey)) { malformed = true; continue; }
        seenRows.add(rowKey);
        if (!finiteAmount(row.amount) || !Array.isArray(row.items)) { malformed = true; continue; }
        const totals = byInstance.get(instanceId) ?? { instanceId, day, ...zeroTotals() };
        totals.totalUsd += row.amount;
        for (const rawItem of row.items) {
          const item = asRecord(rawItem);
          if (!item || !finiteAmount(item.amount)) { malformed = true; continue; }
          if (item.type === "gpu") totals.gpuUsd += item.amount;
          else if (item.type === "disk") totals.storageUsd += item.amount;
          else if (item.type === "bwd" || item.type === "bwu") totals.networkUsd += item.amount;
          else malformed = true;
        }
        byInstance.set(instanceId, totals);
      }
      const next = response.data.next_token;
      // Production currently uses false; the documented final cursor is null.
      if (next === null || next === false) {
        result.complete = !malformed; result.reason = malformed ? "billing_rows_incomplete" : "provider_charges_reported"; break;
      }
      if (typeof next !== "string" || !next || next.length > 8192 || seenTokens.has(next)) {
        result.reason = "billing_pagination_invalid"; break;
      }
      seenTokens.add(next); token = next;
      result.reason = "billing_page_limit_reached";
    }
  } catch { result.reason = "billing_request_failed"; }
  result.charges = [...byInstance.values()];
  for (const charge of result.charges) {
    result.totals.totalUsd += charge.totalUsd; result.totals.gpuUsd += charge.gpuUsd;
    result.totals.storageUsd += charge.storageUsd; result.totals.networkUsd += charge.networkUsd;
  }
  return result;
}
