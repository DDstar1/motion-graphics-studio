import test from "node:test";
import assert from "node:assert/strict";
import { editedMergePlan, mergeFingerprint } from "../src/lib/edited-merge-plan.ts";

const r2 = (id) => `r2:videos/owner/project/${id}.mp4`;
const clip = (id, video = true) => ({ id, status: video ? "validated" : "draft", video_url: video ? r2(id) : null, continues_previous: false });

test("merged clips keep their story numbers when unfinished clips are skipped", () => {
  const numbers = [];
  const plan = editedMergePlan([clip("a"), clip("b", false), clip("c"), clip("d")], [], numbers);
  assert.deepEqual(plan.map(item => item.source), [r2("a"), r2("c"), r2("d")]);
  assert.deepEqual(numbers, [1, 3, 4]);
});

test("labelled and unlabelled merges are separate exports; unlabelled keeps the old name", () => {
  const plan = editedMergePlan([clip("a"), clip("c")], []);
  assert.deepEqual(mergeFingerprint(plan), [r2("a"), r2("c")]);
  assert.deepEqual(mergeFingerprint(plan, null), [r2("a"), r2("c")]);
  const labelled = mergeFingerprint(plan, [1, 2]);
  assert.notDeepEqual(labelled, mergeFingerprint(plan));
  assert.notDeepEqual(labelled, mergeFingerprint(plan, [1, 3]));
});
