import test from "node:test";
import assert from "node:assert/strict";
import { calculateVastCharge, isWaitlistOfferActive, WAITLIST_OFFER_DISCOUNT_PERCENT } from "../src/lib/server/vast-pricing.ts";

test("Vast charge includes the worker cold start and rounds the GPU cost once", () => {
  const result = calculateVastCharge({
    runtimeMs: 416_000,
    coldBootMs: 115_000,
    hourlyCents: 29.68,
    profitCents: 3,
  });
  assert.equal(result.billableMs, 531_000);
  assert.equal(result.chargeCents, 8);
  assert.ok(result.gpuCents > 4 && result.gpuCents < 5);
});

test("invalid timing and rate values cannot make a negative charge", () => {
  assert.deepEqual(calculateVastCharge({
    runtimeMs: -1,
    coldBootMs: Number.NaN,
    hourlyCents: -20,
    profitCents: -3,
  }), { billableMs: 0, gpuCents: 0, chargeCents: 0 });
});

test("the waitlist rate expires after November 1, 2026", () => {
  assert.equal(WAITLIST_OFFER_DISCOUNT_PERCENT, 50);
  assert.equal(isWaitlistOfferActive(new Date("2026-11-01T23:59:59.999Z")), true);
  assert.equal(isWaitlistOfferActive(new Date("2026-11-02T00:00:00.000Z")), false);
});
