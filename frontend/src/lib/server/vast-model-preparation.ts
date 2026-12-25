import "server-only";
import { adminClient } from "./admin.ts";
import { logVastWorkerEvent } from "./vast-worker-events.ts";
import { readVastOwnedVolumes, vastStorageRequest } from "./vast-model-volumes.ts";
import { availableVastModelVolumes, vastModelVolumesEnabled } from "../vast-model-volume-policy.ts";
import { parseVastVolumeBudgetState, reconcileVastVolumeBudget, summarizeVastVolumeBudget } from "../vast-volume-budget.ts";

const TABLE = "comfyTR_vast_model_preparation";
export const VAST_MODEL_PREPARATION_INTERVAL_MS = 10 * 60_000;
const LEASE_MS = 120_000;
const MODE = "model_storage" as const;
type CheckStatus = "disabled" | "checking" | "recent" | "waiting_for_cloud_connection" | "waiting_for_model_source" | "waiting_for_r2_transfer_support" | "unavailable";
type CheckResult = { status: CheckStatus; mode: typeof MODE; interval_minutes: 10; message: string };
const result = (status: CheckStatus, message: string): CheckResult => ({ status, mode: MODE, interval_minutes: 10, message });
function modelSource(value: unknown): { provider: "r2"; prefix: string } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  if (source.provider !== "r2" || typeof source.prefix !== "string" || source.prefix.length > 200 ||
      !/^(?:[A-Za-z0-9_-]+\/)+$/.test(source.prefix)) return null;
  // Preserve only source identity, never arbitrary configuration/credentials.
  return { provider: "r2", prefix: source.prefix };
}

export function vastModelPreparationEnabled() {
  return process.env.VAST_MODEL_PREPARATION_MODE !== "disabled" && vastModelVolumesEnabled();
}

export async function getVastModelPreparationStatus() {
  try {
    const row = await adminClient().from(TABLE).select("enabled,state,checked_at").eq("id", "models").single();
    if (row.error || !row.data) throw new Error("Preparation status unavailable");
    const state = row.data.state as Record<string, unknown>;
    return { available: true, enabled: row.data.enabled && vastModelPreparationEnabled(),
      checked_at: Number.isFinite(Date.parse(row.data.checked_at)) ? row.data.checked_at : null,
      status: typeof state.status === "string" ? state.status : "not_checked",
      message: typeof state.message === "string" ? state.message : "Awaiting the first storage check.", source: modelSource(state.source) };
  } catch { return { available: false, enabled: false, checked_at: null, status: "unavailable", message: "Preparation status unavailable.", source: null }; }
}

// This endpoint enables storage preflight, not the preserved GPU-standby
// supervisor. There is intentionally no GPU/rental/copy mutation here: the
// account must first have a connected, populated and tested model source.
// A cloud connection alone is not proof that the required model files exist.
export async function maintainVastModelPreparation(): Promise<CheckResult> {
  if (!vastModelPreparationEnabled()) return result("disabled", "Vast model-storage checks are disabled.");
  const admin = adminClient(), now = Date.now(), token = crypto.randomUUID();
  const current = await admin.from(TABLE).select("enabled,checked_at").eq("id", "models").single();
  if (current.error || !current.data) throw new Error("Model preparation state unavailable");
  if (!current.data.enabled) return result("disabled", "Vast model-storage checks are disabled.");
  const recent = (value: unknown) => typeof value === "string" && Number.isFinite(Date.parse(value)) &&
    Date.parse(value) <= now + 5_000 && now - Date.parse(value) < VAST_MODEL_PREPARATION_INTERVAL_MS;
  if (recent(current.data.checked_at)) return result("recent", "The next model-storage check is due ten minutes after the last check.");
  const claim = await admin.from(TABLE).update({ lease_token: token, lease_until: new Date(now + LEASE_MS).toISOString() })
    .eq("id", "models").eq("enabled", true).lt("lease_until", new Date(now).toISOString()).select("checked_at,state").maybeSingle();
  if (claim.error) throw new Error("Model preparation lease unavailable");
  if (!claim.data) return result("checking", "Another model-storage check is already running.");
  try {
    // Recheck cadence after claiming: a concurrent caller may have completed
    // between our first read and the conditional lease acquisition.
    if (recent(claim.data.checked_at)) return result("recent", "A model-storage check has just completed.");
    const source = modelSource(claim.data.state?.source);
    let response: CheckResult, details: Record<string, unknown>;
    try {
      const [owned, connections, savedBudget] = await Promise.all([
        readVastOwnedVolumes(), vastStorageRequest("users/cloud_integrations/") as Promise<unknown>,
        admin.from("comfyTR_vast_volume_budget").select("state,budget_usd").eq("id", "models").single(),
      ]);
      if (!Array.isArray(connections) || connections.some(row => !row || typeof row !== "object" || Array.isArray(row)))
        throw new Error("Cloud connection inventory unavailable");
      if (savedBudget.error || !savedBudget.data) throw new Error("Volume budget unavailable");
      const budget = summarizeVastVolumeBudget(reconcileVastVolumeBudget(parseVastVolumeBudgetState(savedBudget.data.state), owned, now),
        Number(savedBudget.data.budget_usd));
      const supported = connections.filter(row => ["s3", "hf", "b2", "drive", "dropbox"].includes(String(row.cloud_type)));
      response = source?.provider === "r2"
        ? result("waiting_for_r2_transfer_support", "R2 remains selected. Model preparation is waiting for a verified GPU-free R2-to-Vast transfer method.")
        : supported.length
        ? result("waiting_for_model_source", "Connect a populated model-source bucket and validate GPU-free copying before storage preparation can begin.")
        : result("waiting_for_cloud_connection", "Connect model-source cloud storage in Vast before storage preparation can begin.");
      details = { owned_volume_count: owned.length, available_standard_volumes: availableVastModelVolumes(owned, "standard").length,
        available_enhanced_volumes: availableVastModelVolumes(owned, "enhanced").length,
        supported_cloud_connections: supported.length, volume_budget: budget,
        ...(source ? { source_provider: source.provider, source_prefix: source.prefix } : {}),
        gpu_actions: 0, storage_purchases: 0, copies_started: 0 };
    } catch {
      response = result("unavailable", "Storage preflight could not be verified. The checker will retry after ten minutes.");
      details = { reason: "storage_preflight_unavailable", gpu_actions: 0, storage_purchases: 0, copies_started: 0 };
    }
    const state = { version: 1, ...(source ? { source } : {}), ...response, details };
    const saved = await admin.from(TABLE).update({ state, checked_at: new Date(now).toISOString() })
      .eq("id", "models").eq("lease_token", token).gt("lease_until", new Date().toISOString()).select("id").maybeSingle();
    if (saved.error || !saved.data) throw new Error("Model preparation lease lost");
    try {
      await logVastWorkerEvent({ profile: "standard", event: "model_preparation_check", event_key: token,
        duration_ms: Date.now() - now, details: { mode: MODE, status: response.status, ...details } });
    } catch { console.warn("Vast model-preparation audit deferred; the latest check remains stored"); }
    return response;
  } finally {
    const released = await admin.from(TABLE).update({ lease_token: null, lease_until: new Date(0).toISOString() })
      .eq("id", "models").eq("lease_token", token);
    if (released.error) console.warn("Vast model-preparation lease release deferred");
  }
}
