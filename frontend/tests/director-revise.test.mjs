import test from "node:test";
import assert from "node:assert/strict";
import { newClip, newProject, reviseResultMatchesTarget, shouldRejectReviseResult } from "../src/lib/studio-model.ts";

// Clip descriptions from the 2026-09-27 "Last Train in Kyoto" incident, where a
// recompile of clip 2 came back with clip 6's scene.
const scenes = [
  "@Yuki rides the last Kyoto train at night, resting her head against the window as blurred city lights pass outside; she falls asleep.",
  "@Yuki wakes in the same train carriage to a sudden silence and discovers floating paper lanterns glowing softly above the aisle and seats.",
  "@Yuki turns toward the aisle and sees every seat occupied by calm well-dressed foxes reading newspapers and holding briefcases.",
  "The oldest fox calmly closes his newspaper, stands from his seat, and bows politely toward @Yuki.",
  "The oldest fox extends a small red umbrella toward @Yuki, and she accepts it with shaking hands.",
  "The train enters a luminous tunnel of light; when the glow clears, @Yuki is alone in the silent carriage, still holding the umbrella.",
];
function project() {
  return { ...newProject("Kyoto", "story"), clips: scenes.map((description, i) => ({ ...newClip(i), description })) };
}

test("a recompile that returns the target clip, lightly reworded, is accepted", () => {
  const p = project();
  const reworded = "@Yuki wakes in the silent train carriage and discovers floating paper lanterns glowing softly above the seats and aisle.";
  assert.equal(reviseResultMatchesTarget(p, p.clips[1].id, scenes[1], reworded), true);
});

test("a recompile that returns another clip's scene is rejected", () => {
  const p = project();
  assert.equal(reviseResultMatchesTarget(p, p.clips[1].id, scenes[1], scenes[5]), false);
  assert.equal(reviseResultMatchesTarget(p, p.clips[1].id, scenes[1], scenes[2]), false);
});

test("a first compile is not rejected when related planned scenes overlap", () => {
  const p = project();
  const target = p.clips[1];
  assert.equal(shouldRejectReviseResult(p, target, scenes[1], scenes[2]), false);
});

test("a later recompile still rejects a response for another clip", () => {
  const p = project();
  const target = { ...p.clips[1], technicalPrompt: "already reviewed" };
  assert.equal(shouldRejectReviseResult(p, target, scenes[1], scenes[2]), true);
});

test("a requested rewrite unlike every clip is not mistaken for another clip", () => {
  const p = project();
  const rewrite = "Snow begins to fall outside as @Yuki blinks awake, confused, pressing her palm to the cold glass.";
  assert.equal(reviseResultMatchesTarget(p, p.clips[1].id, scenes[1], rewrite), true);
});

// Neighbouring clips in one room. The returned scene is the right one, but it
// restates the shared setting the way clip 1's brief does (2026-12-15).
const studyScenes = [
  "Continuing in the library at night, Ruth sits on the right side of the oak table while Omar remains on the left, his expression puzzled. The map rests between them as Ruth points at the lamp. The steady two-shot preserves warm lamp light, rain ambience and quiet piano.",
  "Ruth lifts the compass and holds it up between them, then lowers it and turns her open palm toward the dark window.",
  "Omar nods slowly and closes the atlas.",
];
const restated = "Continuing in the library at night, Ruth sits on the right side of the oak table while Omar remains on the left, his expression puzzled. She lifts the compass from the map, holds it up, then lowers it and turns her palm toward the window. The steady two-shot preserves warm lamp light, rain ambience and quiet piano.";

test("a correct rewrite that restates the shared setting is accepted", () => {
  const p = { ...newProject("Library", "story"), clips: studyScenes.map((description, i) => ({ ...newClip(i), description })) };
  assert.equal(reviseResultMatchesTarget(p, p.clips[1].id, studyScenes[1], restated), true);
  assert.equal(reviseResultMatchesTarget(p, p.clips[1].id, studyScenes[1], studyScenes[0]), false);
  assert.equal(reviseResultMatchesTarget(p, p.clips[1].id, studyScenes[1], "Omar nods, then slowly closes the atlas."), false);
});
