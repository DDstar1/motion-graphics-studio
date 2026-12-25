import test from "node:test";
import assert from "node:assert/strict";
import { PENDING_MERGE_MAX_AGE_MS, claimPendingMerge, forgetPendingMerge, hasPendingMerge, rememberPendingMerge } from "../src/lib/pending-merge.ts";

function fakeStore() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
}

test("a started merge is remembered per project until it expires", () => {
  const store = fakeStore();
  rememberPendingMerge("a", 1_000, store);
  assert.equal(hasPendingMerge("a", 2_000, store), true);
  assert.equal(hasPendingMerge("b", 2_000, store), false);
  assert.equal(hasPendingMerge("a", 1_000 + PENDING_MERGE_MAX_AGE_MS, store), false);
  forgetPendingMerge("a", store);
  assert.equal(hasPendingMerge("a", 2_000, store), false);
});

test("only one caller downloads a finished merge", () => {
  const store = fakeStore();
  rememberPendingMerge("a", 1_000, store);
  assert.equal(claimPendingMerge("a", store), true);
  assert.equal(claimPendingMerge("a", store), false);
});

test("blocked browser storage never prevents a merge or its download", () => {
  const blocked = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); }, removeItem() { throw new Error("blocked"); } };
  assert.doesNotThrow(() => rememberPendingMerge("a", 1, blocked));
  assert.equal(hasPendingMerge("a", 1, blocked), false);
  assert.equal(claimPendingMerge("a", blocked), true);
  assert.equal(claimPendingMerge("a", null), true);
});
