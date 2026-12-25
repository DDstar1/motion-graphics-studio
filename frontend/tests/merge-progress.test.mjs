import test from "node:test";
import assert from "node:assert/strict";
import { processingPercent } from "../src/lib/server/video-processor.ts";

test("processor step labels become a merge percentage", () => {
  assert.equal(processingPercent("processing:42"), 42);
  assert.equal(processingPercent("processing:0"), 0);
  assert.equal(processingPercent("uploading"), 99);
  assert.equal(processingPercent("processing"), null);
  assert.equal(processingPercent("queued"), null);
  assert.equal(processingPercent("processing:100"), null);
  assert.equal(processingPercent(undefined), null);
});

test("the merge button only shows a reported, bounded percentage", async () => {
  const { mergeProgressPercent } = await import("../src/lib/merge-progress.ts");
  assert.equal(mergeProgressPercent({ processing: { percent: 42 } }), 42);
  assert.equal(mergeProgressPercent({ processing: { percent: 120 } }), 99);
  assert.equal(mergeProgressPercent({ processing: { percent: null } }), null);
  assert.equal(mergeProgressPercent({}), null);
});
