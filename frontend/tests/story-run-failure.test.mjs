import test from "node:test";
import assert from "node:assert/strict";
import { storyRunFailureResolved } from "../src/lib/story-run-failure.ts";

const clips = ["validated", "validated", "validated", "validated", "validated", "draft"].map((status) => ({ status }));

test("a failed story run is resolved once its failed clip has been validated", () => {
  assert.equal(storyRunFailureResolved({ status: "failed", next_position: 5 }, clips), true);
});

test("an unrepaired failure, other run states and missing data stay visible", () => {
  assert.equal(storyRunFailureResolved({ status: "failed", next_position: 6 }, clips), false);
  assert.equal(storyRunFailureResolved({ status: "failed", next_position: 0 }, clips), false);
  assert.equal(storyRunFailureResolved({ status: "paused_funds", next_position: 5 }, clips), false);
  assert.equal(storyRunFailureResolved(null, clips), false);
  assert.equal(storyRunFailureResolved({ status: "failed", next_position: 5 }, undefined), false);
});
