import test from "node:test";
import assert from "node:assert/strict";
import { clipVoiceMode, narratorLines, voiceModeFromPrompt } from "../src/lib/voice-mode.ts";
import { clipNarration } from "../src/lib/narration.ts";
import { hasNarration } from "../src/lib/narration-workflow.ts";

test("classifies dialogue, narration, and mixed prompts", () => {
  assert.equal(voiceModeFromPrompt("scene", "<d>Hi</d>"), "dialogue");
  assert.equal(voiceModeFromPrompt("scene", "<n>Voiceover</n>"), "narration");
  assert.equal(voiceModeFromPrompt("scene", "<n>Intro</n><d>Hello</d>"), "mixed");
});

test("legacy narration projects remain narration without tags", () => {
  assert.equal(voiceModeFromPrompt("narration", "A visual description"), "narration");
  assert.deepEqual(narratorLines("<n start=\"0\" end=\"2\">Read this.</n>"), ["Read this."]);
});

test("stored mode wins over fallback derivation", () => {
  assert.equal(clipVoiceMode({ kind: "scene" }, { technicalPrompt: "<d>Hello</d>", voiceMode: "narration" }), "narration");
});

test("mixed prompts send only narrator words to narrator audio", () => {
  assert.equal(clipNarration({ technicalPrompt: "<n>Voiceover.</n><d>Hello.</d>" }), "Voiceover.");
});

test("unified projects expose narration only when a clip contains narrator audio", () => {
  assert.equal(hasNarration({ kind: "scene", clips: [{ technicalPrompt: "<d>Hello.</d>", voiceMode: undefined }] }), false);
  assert.equal(hasNarration({ kind: "scene", clips: [{ technicalPrompt: "<n>Voiceover.</n>", voiceMode: undefined }] }), true);
  assert.equal(hasNarration({ kind: "scene", clips: [{ technicalPrompt: "<n>Intro.</n><d>Hello.</d>", voiceMode: undefined }] }), true);
});
