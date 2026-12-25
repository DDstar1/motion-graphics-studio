import test from "node:test";
import assert from "node:assert/strict";
import { reconcilePromptMode } from "../src/lib/director-contract.ts";

const refPrompt = "subject_definitions: A lone player.\n\nsummary: Chess.\n\nretention_analysis: Hook.\n\ndetailed_description: [Shot 1] A chessboard; one player moves both sides.\n\noverall_soundscape: Quiet room.\n\nnon_diegetic_music: Low strings.";

test("an image-reference prompt with no images becomes a text-only prompt", () => {
  const clip = { mode: "Ref2VA", referenceIds: [], technicalPrompt: refPrompt };
  reconcilePromptMode(clip);
  assert.equal(clip.mode, "T2VA");
  assert.equal(clip.technicalPrompt, "integrated_multimodal_description: [Shot 1] A chessboard; one player moves both sides.\n\noverall_soundscape: Quiet room.\n\nnon_diegetic_music: Low strings.");
});

test("a text-only prompt drops images it never uses", () => {
  const clip = { mode: "T2VA", referenceIds: ["a"], technicalPrompt: "integrated_multimodal_description: A scale.\noverall_soundscape: Room.\nnon_diegetic_music: N/A" };
  reconcilePromptMode(clip);
  assert.deepEqual(clip.referenceIds, []);
});

test("prompts that point at a picture are left for the normal check", () => {
  const missing = { mode: "Ref2VA", referenceIds: [], technicalPrompt: refPrompt.replace("A lone player", "<Picture 1> Chris") };
  reconcilePromptMode(missing);
  assert.equal(missing.mode, "Ref2VA");
  const valid = { mode: "Ref2VA", referenceIds: ["a"], technicalPrompt: refPrompt };
  reconcilePromptMode(valid);
  assert.equal(valid.mode, "Ref2VA");
  assert.deepEqual(valid.referenceIds, ["a"]);
});

test("a text-only clip written in the image-reference layout gets the text-only layout", () => {
  const clip = { mode: "T2VA", referenceIds: ["a"], technicalPrompt: refPrompt };
  reconcilePromptMode(clip);
  assert.equal(clip.mode, "T2VA");
  assert.deepEqual(clip.referenceIds, []);
  assert.match(clip.technicalPrompt, /^integrated_multimodal_description: \[Shot 1\]/);
  assert.doesNotMatch(clip.technicalPrompt, /subject_definitions|retention_analysis|summary:/);
});

import { resolvePictureLabels } from "../src/lib/director-contract.ts";
const refs = [{ id: "ada", name: "@Ada", slug: "ada" }, { id: "chris", name: "@Chris", slug: "chris" }, { id: "grace", name: "@Grace", slug: "grace_2" }];
const labelled = "subject_definitions: <Subject 1> is Smooth Chris from <Picture 1>, calm.\n<Subject 2> is Ada from <Picture 2>, curious.\n\nsummary: S\n\nretention_analysis: R\n\ndetailed_description: <Subject 1> waits while <Subject 2> looks.\n\noverall_soundscape: Room.\n\nnon_diegetic_music: N/A";

test("missing images are attached from the picture lines that name them", () => {
  const clip = { mode: "Ref2VA", referenceIds: ["chris"], technicalPrompt: labelled };
  resolvePictureLabels(clip, refs);
  assert.deepEqual(clip.referenceIds, ["chris", "ada"]);
  const none = { mode: "T2VA", referenceIds: [], technicalPrompt: labelled.replace("Ada from", "@grace_2 from") };
  resolvePictureLabels(none, refs);
  assert.deepEqual(none.referenceIds, ["chris", "grace"]);
  assert.equal(none.mode, "Ref2VA");
});

test("unclear or conflicting picture lines are left for the normal check", () => {
  const unknown = { mode: "Ref2VA", referenceIds: [], technicalPrompt: labelled.replace("Ada from", "a stranger from") };
  resolvePictureLabels(unknown, refs);
  assert.deepEqual(unknown.referenceIds, []);
  const both = { mode: "Ref2VA", referenceIds: [], technicalPrompt: labelled.replace("Ada from", "Ada and Grace from") };
  resolvePictureLabels(both, refs);
  assert.deepEqual(both.referenceIds, []);
  const reordered = { mode: "Ref2VA", referenceIds: ["ada"], technicalPrompt: labelled };
  resolvePictureLabels(reordered, refs);
  assert.deepEqual(reordered.referenceIds, ["ada"]);
});

import { withoutMediaLabels } from "../src/lib/director-contract.ts";
test("audio and video labels become plain words", () => {
  assert.equal(withoutMediaLabels("Narrator voice from <Audio 1> over <Video 2>; chair from <Picture 1>."),
    "Narrator voice from the narration audio over the scene; chair from <Picture 1>.");
});
