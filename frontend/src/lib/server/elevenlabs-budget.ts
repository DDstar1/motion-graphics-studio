import "server-only";
import { ElevenLabsError } from "../elevenlabs.ts";
import { ELEVEN_UNAVAILABLE } from "../narration-workflow.ts";
import { elevenSubscription, elevenRequest } from "./elevenlabs.ts";
import { readMediaJsonVersion, writeMediaJsonVersion } from "./video-storage.ts";

export type ElevenCreditState = { version: 1; epoch: number; committed: number; blockedUntil?: number;
  held: Record<string, { credits: number; baseline: number; at: number }> };
type Subscription = { active: boolean; used: number; limit: number; nextReset?: number };
export type CreditStore = {
  read: () => Promise<{ value: ElevenCreditState; etag: string } | null>;
  write: (value: ElevenCreditState, etag: string | null) => Promise<boolean>;
  subscription: () => Promise<Subscription>;
};
const path = "r2:audio/elevenlabs-platform-credit-state.json";
const store: CreditStore = { read: () => readMediaJsonVersion<ElevenCreditState>(path),
  write: (value, etag) => writeMediaJsonVersion(path, value, etag), subscription: elevenSubscription };
const margin = () => {
  const configured = Number(process.env.ELEVENLABS_CREDIT_RESERVE ?? 1000);
  return Number.isFinite(configured) && configured >= 0 ? configured : 1000;
};
function valid(subscription: Subscription) {
  return subscription.active && [subscription.used, subscription.limit].every(Number.isFinite)
    && subscription.used >= 0 && subscription.limit >= subscription.used;
}
function stateFor(value: ElevenCreditState | undefined, subscription: Subscription): ElevenCreditState {
  if (value && (value.version !== 1 || !Number.isFinite(value.committed) || !value.held || typeof value.held !== "object"))
    throw new ElevenLabsError(ELEVEN_UNAVAILABLE, 503);
  return { version: 1, epoch: subscription.nextReset ?? 0,
    blockedUntil: value?.blockedUntil,
    committed: value?.epoch === (subscription.nextReset ?? 0) ? Math.max(value.committed, subscription.used) : subscription.used,
    // Unknown paid outcomes survive a billing reset; never guess that they are free.
    held: { ...value?.held } };
}
function remaining(state: ElevenCreditState, subscription: Subscription) {
  const reservations = Object.values(state.held);
  if (reservations.some(item => !Number.isFinite(item.credits) || item.credits <= 0)) throw new ElevenLabsError(ELEVEN_UNAVAILABLE, 503);
  return subscription.limit - Math.max(state.committed, subscription.used) - reservations.reduce((sum, item) => sum + item.credits, 0);
}
export async function elevenNarrationAvailable(required = 0, runtime = store) {
  const subscription = await runtime.subscription();
  if (!valid(subscription)) return false;
  const current = await runtime.read();
  if ((current?.value.blockedUntil ?? 0) > Date.now()) return false;
  return remaining(stateFor(current?.value, subscription), subscription) >= margin() + Math.max(1, required);
}
export async function reserveElevenCredits(id: string, credits: number, runtime = store) {
  if (!Number.isSafeInteger(credits) || credits <= 0) throw new ElevenLabsError("Invalid narration estimate.");
  const subscription = await runtime.subscription();
  if (!valid(subscription)) throw new ElevenLabsError(ELEVEN_UNAVAILABLE, 503);
  for (let attempt = 0; attempt < 8; attempt++) {
    const current = await runtime.read(), next = stateFor(current?.value, subscription);
    if ((next.blockedUntil ?? 0) > Date.now()) throw new ElevenLabsError(ELEVEN_UNAVAILABLE, 503);
    if (next.held[id]) throw new ElevenLabsError("This narration request is running or unconfirmed. It will not be purchased again automatically.", 409);
    if (Object.keys(next.held).length >= 1000 || remaining(next, subscription) < credits + margin()) throw new ElevenLabsError(ELEVEN_UNAVAILABLE, 503);
    next.held[id] = { credits, baseline: subscription.used, at: Date.now() };
    if (await runtime.write(next, current?.etag ?? null)) return;
  }
  throw new ElevenLabsError("Narration preparation is busy. Please try again shortly.", 409);
}
/** A confirmed billing/permission rejection disables new public purchases promptly. */
export async function reportElevenUnavailable(runtime = store) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const current = await runtime.read();
    if (!current) return;
    const next = { ...current.value, blockedUntil: Date.now() + 5 * 60_000 };
    if (await runtime.write(next, current.etag)) return;
  }
}
export async function settleElevenCredits(id: string, outcome: "spent" | "rejected", runtime = store, actualCredits?: number) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const current = await runtime.read();
    if (!current?.value.held[id]) return;
    const next = structuredClone(current.value), reservation = next.held[id];
    const charge = actualCredits !== undefined && Number.isFinite(actualCredits) && actualCredits >= 0 ? Math.ceil(actualCredits) : reservation.credits;
    if (outcome === "spent") next.committed = Math.max(next.committed, reservation.baseline) + charge;
    delete next.held[id];
    if (await runtime.write(next, current.etag)) return;
  }
  // Retaining a reservation is safer than admitting another charge on uncertainty.
  throw new ElevenLabsError("Narration accounting is still settling. Your audio is preserved.", 503);
}

/** Owner-only legacy tools share the same account allowance as public narration. */
export async function budgetedElevenRequest(id: string, credits: number, path: string, body: unknown, timeout: number) {
  try { await reserveElevenCredits(id, credits); }
  catch (error) { if (error instanceof ElevenLabsError) error.confirmedRejection = true; throw error; }
  let response: Response;
  try { response = await elevenRequest(path, body, timeout); }
  catch (error) {
    if (error instanceof ElevenLabsError && error.confirmedRejection) {
      if ([402, 403, 503].includes(error.status)) await reportElevenUnavailable();
      await settleElevenCredits(id, "rejected");
    }
    throw error;
  }
  const characterCost = response.headers.get("character-cost");
  await settleElevenCredits(id, "spent", undefined, characterCost === null ? undefined : Number(characterCost));
  return response;
}
