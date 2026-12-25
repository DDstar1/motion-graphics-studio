import test from "node:test";
import assert from "node:assert/strict";
import {
  isVideoGenerationOpen,
  canStartVideoGeneration,
  VIDEO_GENERATION_LAUNCH_MESSAGE,
} from "../src/lib/generation-launch.ts";

test("video generation opens on November 6, 2026", () => {
  assert.equal(isVideoGenerationOpen(new Date("2026-11-05T23:59:59.999Z")), false);
  assert.equal(isVideoGenerationOpen(new Date("2026-11-06T00:00:00.000Z")), true);
  assert.equal(canStartVideoGeneration(false, new Date("2026-11-05T23:59:59.999Z")), false);
  assert.equal(canStartVideoGeneration(true, new Date("2026-11-05T23:59:59.999Z")), true);
  assert.match(VIDEO_GENERATION_LAUNCH_MESSAGE, /launches on November 6/i);
});
