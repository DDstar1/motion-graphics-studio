type VastChargeInput = {
  runtimeMs: number;
  coldBootMs?: number | null;
  hourlyCents: number;
  profitCents: number;
};

// The launch offer lasts through November 1 in the 2026 launch window.
export const WAITLIST_OFFER_END = new Date("2026-11-02T00:00:00.000Z");
// About $0.11 instead of $0.18 per clip (3-cent vs 10-cent fee on ~$0.08 GPU).
export const WAITLIST_OFFER_DISCOUNT_PERCENT = 40;

export function isWaitlistOfferActive(now = new Date()) {
  return now < WAITLIST_OFFER_END;
}

function nonNegative(value: number) {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

// The worker is billed from the time it begins booting or resuming until the
// render has finished. Keeping that cost in the calculation means the final
// wallet charge reflects the full GPU time for this particular generation.
export function calculateVastCharge({ runtimeMs, coldBootMs, hourlyCents, profitCents }: VastChargeInput) {
  const billableMs = nonNegative(runtimeMs) + nonNegative(coldBootMs ?? 0);
  const gpuCents = billableMs / 3_600_000 * nonNegative(hourlyCents);
  return {
    billableMs,
    gpuCents,
    chargeCents: Math.ceil(gpuCents) + nonNegative(profitCents),
  };
}
