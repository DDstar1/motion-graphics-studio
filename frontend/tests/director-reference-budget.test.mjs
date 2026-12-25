import assert from "node:assert/strict";
import test from "node:test";
import { capSuggestedReferences, PLANNED_REFERENCE_BUDGET } from "../src/lib/director-contract.ts";

const clip = (names, text = "") => ({
  description: text, technicalPrompt: text,
  suggestedReferences: names.map((name) => ({ name, description: `${name} image prompt`, category: "Object" })),
});

test("the planned budget is about seven images in total", () => {
  assert.equal(PLANNED_REFERENCE_BUDGET, 7);
});

test("suggestions within the budget are untouched", () => {
  const clips = [clip(["Bisi", "Market"]), clip(["Bisi"])];
  assert.deepEqual(capSuggestedReferences(clips, 3), []);
  assert.deepEqual(clips[0].suggestedReferences.map((s) => s.name), ["Bisi", "Market"]);
});

test("over budget, the subjects in the most clips are kept and the rest dropped everywhere", () => {
  // 5 attached references leave room for 2 distinct suggestions.
  const clips = [
    clip(["Rollo", "Chief Bulbo", "Gold Medals"]),
    clip(["Rollo", "Chief Bulbo", "Nested Clay Pots"]),
    clip(["Rollo", "Chrome Fridge"]),
  ];
  const dropped = capSuggestedReferences(clips, 5);
  assert.deepEqual(dropped.sort(), ["Chrome Fridge", "Gold Medals", "Nested Clay Pots"]);
  assert.deepEqual(clips.map((c) => c.suggestedReferences.map((s) => s.name)), [["Rollo", "Chief Bulbo"], ["Rollo", "Chief Bulbo"], ["Rollo"]]);
});

test("ties go to the subject that appears first", () => {
  const clips = [clip(["Courtyard"]), clip(["Watering Can"])];
  capSuggestedReferences(clips, 6);
  assert.deepEqual(clips.flatMap((c) => c.suggestedReferences.map((s) => s.name)), ["Courtyard"]);
});

test("a dropped subject's @mention becomes its plain name", () => {
  const clips = [clip(["Rollo", "Gold Medals"], "@Rollo holds up @Gold Medals proudly.")];
  capSuggestedReferences(clips, 6);
  assert.equal(clips[0].description, "@Rollo holds up Gold Medals proudly.");
  assert.equal(clips[0].technicalPrompt, "@Rollo holds up Gold Medals proudly.");
});

test("a project already at the budget gets no new suggestions", () => {
  const clips = [clip(["Rollo"]), clip(["Chief Bulbo"])];
  capSuggestedReferences(clips, 7);
  assert.equal(clips.flatMap((c) => c.suggestedReferences).length, 0);
});
