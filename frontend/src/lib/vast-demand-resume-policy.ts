import { STARTUP_HOST_COOLDOWN_MS, STARTUP_MAX_REPLACEMENTS } from "./vast-startup-policy.ts";

export const VAST_RESUME_RETRY_MS = 60_000;
export const VAST_RESUME_CONFIRM_MS = 3 * 60_000;
export const VAST_RESUME_MAX_ATTEMPTS = 3;
export type DemandResume = {
  firstRequestedAt: number; lastRequestedAt: number; attempts: number;
  accepted: number; firstAcceptedAt?: number; failedObservations: number; lastObservedAt?: number;
  lastReplacementCheckAt?: number;
};
export type ReplacementBudgetReservation = {
  id: string; chargedAt: number; replacementDay: string; resetAt: number;
};
type ReplacementReservationRecord = ReplacementBudgetReservation & {
  status: "reserved" | "committed" | "released";
};
export type ReplacementBudget = {
  scope?: "demand";
  attempts?: number; resetAt?: number; exhaustedUntil?: number;
  replacementDay?: string; replacementsToday?: number;
  replacementReservations?: Record<string, ReplacementReservationRecord>;
};
// This ledger lives under the pool's demandReplacementBudget, separately from
// standby maintenance. For actual queued renders this is an audit ledger, not
// an allowance: neither hourly nor daily maintenance limits may block recovery.
export type DemandReplacementBudget = ReplacementBudget & { scope: "demand" };

export function resetReplacementBudget(state: ReplacementBudget, now: number, pending = false) {
  const day = new Date(now).toISOString().slice(0, 10);
  if (state.replacementDay !== day) { state.replacementDay = day; state.replacementsToday = 0; }
  if (state.resetAt && state.resetAt <= now && !pending) { state.attempts = 0; state.resetAt = undefined; }
  if (state.exhaustedUntil && state.exhaustedUntil <= now) state.exhaustedUntil = undefined;
  // Unresolved reservations may belong to a persisted deletion intent. Keep
  // those until explicitly settled; completed receipts only need the current
  // day/hour to prevent duplicate refunds, keeping the ledger bounded.
  for (const [id, receipt] of Object.entries(state.replacementReservations ?? {})) {
    if (receipt.status !== "reserved" && receipt.replacementDay < day && receipt.resetAt <= now)
      delete state.replacementReservations![id];
  }
}

function quotaUntil(state: ReplacementBudget, now: number) {
  if (state.scope === "demand") return 0;
  const hourUntil = (state.attempts ?? 0) >= STARTUP_MAX_REPLACEMENTS ? state.resetAt ?? now + STARTUP_HOST_COOLDOWN_MS : 0;
  const dayUntil = state.scope !== "demand" && (state.replacementsToday ?? 0) >= STARTUP_MAX_REPLACEMENTS
    ? Date.parse(`${new Date(now).toISOString().slice(0, 10)}T00:00:00Z`) + 86_400_000 : 0;
  return Math.max(hourUntil, dayUntil);
}

export function replacementBudgetUntil(state: ReplacementBudget, now: number) {
  // Ignore cached exhaustion from deployments that capped active demand too.
  if (state.scope === "demand") return 0;
  return Math.max(quotaUntil(state, now), state.exhaustedUntil ?? 0);
}

export function chargeReplacement(state: ReplacementBudget, now: number) {
  resetReplacementBudget(state, now);
  const until = replacementBudgetUntil(state, now);
  if (until > now) { state.exhaustedUntil = until; return false; }
  state.attempts = (state.attempts ?? 0) + 1;
  state.replacementsToday = (state.replacementsToday ?? 0) + 1;
  state.resetAt ??= now + STARTUP_HOST_COOLDOWN_MS;
  return true;
}

function validBudgetTime(value: number) {
  return Number.isSafeInteger(value) && value >= 0 && Number.isFinite(new Date(value).getTime());
}

function matchingReservation(state: ReplacementBudget, receipt: ReplacementBudgetReservation | undefined) {
  if (!receipt || typeof receipt.id !== "string" || !receipt.id || receipt.id.length > 200 ||
      !validBudgetTime(receipt.chargedAt) || !validBudgetTime(receipt.resetAt) || receipt.resetAt <= receipt.chargedAt ||
      receipt.replacementDay !== new Date(receipt.chargedAt).toISOString().slice(0, 10)) return undefined;
  const ledger = state.replacementReservations;
  const stored = ledger && Object.hasOwn(ledger, receipt.id) ? ledger[receipt.id] : undefined;
  return stored?.chargedAt === receipt.chargedAt && stored.resetAt === receipt.resetAt &&
    stored.replacementDay === receipt.replacementDay ? stored : undefined;
}

// Callers save this receipt with their removal intent under the shared lease.
// The ledger makes retries and stale copies idempotent; cancellation can return
// only the exact day/window reservation, never another operation's allowance.
export function reserveReplacementBudget(state: ReplacementBudget, now: number, id: string): ReplacementBudgetReservation | null {
  if (!validBudgetTime(now) || typeof id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9:_-]{0,199}$/.test(id)) return null;
  const ledger = state.replacementReservations;
  const previous = ledger && Object.hasOwn(ledger, id) ? ledger[id] : undefined;
  if (previous) return previous.status === "released" || !matchingReservation(state, previous) ? null : {
    id: previous.id, chargedAt: previous.chargedAt, replacementDay: previous.replacementDay, resetAt: previous.resetAt,
  };
  if (!chargeReplacement(state, now)) return null;
  const receipt = { id, chargedAt: now, replacementDay: state.replacementDay!, resetAt: state.resetAt! };
  state.replacementReservations ??= {};
  state.replacementReservations[id] = { ...receipt, status: "reserved" };
  return receipt;
}

// A persisted may-have-started deletion marker must veto this at the call site.
// Accepted/ambiguous requests keep their reservation even when later lookups
// fail; callers commit once DELETE acceptance/disappearance is established.
export function releaseReplacementBudget(
  state: ReplacementBudget, receipt: ReplacementBudgetReservation | undefined, now: number,
): boolean {
  const stored = matchingReservation(state, receipt);
  if (!stored || stored.status !== "reserved" || !validBudgetTime(now) || now < stored.chargedAt) return false;
  const priorQuotaUntil = quotaUntil(state, now);
  if (state.replacementDay === stored.replacementDay)
    state.replacementsToday = Math.max(0, (state.replacementsToday ?? 0) - 1);
  if (state.resetAt === stored.resetAt)
    state.attempts = Math.max(0, (state.attempts ?? 0) - 1);
  stored.status = "released";
  // An earlier exhausted check may have cached the quota boundary. Remove
  // that stale boundary while retaining an independent startup cooldown.
  if (state.exhaustedUntil === priorQuotaUntil) state.exhaustedUntil = quotaUntil(state, now) || undefined;
  return true;
}

export function commitReplacementBudget(
  state: ReplacementBudget, receipt: ReplacementBudgetReservation | undefined, now: number,
): boolean {
  const stored = matchingReservation(state, receipt);
  if (!stored || stored.status === "released" || !validBudgetTime(now) || now < stored.chargedAt) return false;
  stored.status = "committed";
  return true;
}

export function stoppedForDemand(worker: Record<string, unknown>) {
  return ["stopped", "exited", "scheduling"].includes(String(worker.actual_status));
}

// Real demand cannot wait forever for a wake request to be accepted. The
// original clock never resets; callers must confirm repeated fresh stopped
// observations before replacing, even when every wake API request failed.
export function demandResumeAction(previous: DemandResume | undefined, now: number) {
  if (!previous) return "resume";
  if (now - previous.firstRequestedAt >= VAST_RESUME_CONFIRM_MS)
    return previous.failedObservations >= 2 ? "replace" : "wait";
  if (previous.attempts < VAST_RESUME_MAX_ATTEMPTS)
    return now - previous.lastRequestedAt >= VAST_RESUME_RETRY_MS ? "resume" : "wait";
  return "wait";
}
