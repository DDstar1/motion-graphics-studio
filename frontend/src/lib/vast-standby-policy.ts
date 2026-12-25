import { normalizeGpuIds, positiveId, type VastGpuIdentity } from "./vast-passive-inspection.ts";
import type { ReplacementBudgetReservation } from "./vast-demand-resume-policy.ts";
export const STANDBY_UNAVAILABLE_MAX_GAP_MS = 30 * 60_000;
export type StandbyGpuIdentity = Pick<VastGpuIdentity, "instanceId" | "machineId" | "gpuIds">;
export type StandbyUnavailableStreak = {
  identityKey: string;
  firstAt: number;
  lastAt: number;
  count: number;
};
export type StandbyReplacementPending = {
  instanceId: number;
  machineId: number;
  gpuIds: number[];
  requestedAt: number;
  phase: "remove" | "recruit";
  removedAt?: number;
  removalMayHaveStarted?: boolean;
  budgetReservation?: ReplacementBudgetReservation;
};

function timestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function identityKey(identity: StandbyGpuIdentity | undefined): string | null {
  if (!identity || !positiveId(identity.instanceId) || !positiveId(identity.machineId)) return null;
  const ids = normalizeGpuIds(identity.gpuIds);
  return ids ? JSON.stringify([identity.instanceId, identity.machineId, ids]) : null;
}
function validStreak(streak: StandbyUnavailableStreak | undefined): streak is StandbyUnavailableStreak {
  return !!streak && typeof streak.identityKey === "string" && timestamp(streak.firstAt) && timestamp(streak.lastAt) &&
    streak.firstAt <= streak.lastAt && Number.isSafeInteger(streak.count) && streak.count >= 1;
}

// Only affirmative exact-GPU unavailability extends a streak. Available,
// unknown, a different allocation, or an excessive observation gap breaks it.
export function observeUnavailable(
  previous: StandbyUnavailableStreak | undefined,
  evidence: { availability: "available" | "unavailable" | "unknown"; identity?: StandbyGpuIdentity; at: number },
): StandbyUnavailableStreak | undefined {
  const key = identityKey(evidence.identity);
  if (evidence.availability !== "unavailable" || !key || !timestamp(evidence.at)) return undefined;
  const fresh = { identityKey: key, firstAt: evidence.at, lastAt: evidence.at, count: 1 };
  if (!validStreak(previous) || previous.identityKey !== key || evidence.at < previous.lastAt ||
      evidence.at - previous.lastAt > STANDBY_UNAVAILABLE_MAX_GAP_MS) return fresh;
  // An HTTP retry must not manufacture a second independent observation.
  if (evidence.at === previous.lastAt) return previous;
  return { ...previous, lastAt: evidence.at, count: Math.min(previous.count + 1, Number.MAX_SAFE_INTEGER) };
}

// This is a candidate decision only. The caller still needs the lease, an
// available replacement budget, active-job protection and a fresh provider
// observation of this same allocation immediately before destructive action.
// Confirmation happens within this invocation, rather than leaving a known
// unavailable GPU cached until another scheduled check.
export function standbyUnavailableEligible(
  streak: StandbyUnavailableStreak | undefined, identity: StandbyGpuIdentity | undefined, now: number,
): boolean {
  const key = identityKey(identity);
  return !!key && timestamp(now) && validStreak(streak) && streak.identityKey === key &&
    now >= streak.lastAt && now - streak.lastAt <= STANDBY_UNAVAILABLE_MAX_GAP_MS;
}
