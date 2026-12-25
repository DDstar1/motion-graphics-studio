import test from "node:test";
import assert from "node:assert/strict";
import { elevenEngineSuffix, nextCatalogueDelay } from "../src/lib/catalogue-retry.ts";

test("a healthy voice list refreshes each minute; a failed one retries quickly", () => {
  assert.equal(nextCatalogueDelay(0, true), 60_000);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map(n => nextCatalogueDelay(n, false)), [2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000]);
});

test("loading is not reported as unavailable", () => {
  assert.equal(elevenEngineSuffix(null), " · loading…");
  assert.equal(elevenEngineSuffix({ available: false }), " · temporarily unavailable");
  assert.equal(elevenEngineSuffix({ available: true }), "");
});
