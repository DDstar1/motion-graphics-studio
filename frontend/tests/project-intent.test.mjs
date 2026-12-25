import test from "node:test";
import assert from "node:assert/strict";
import { classifyProjectIntentWith } from "../src/lib/project-intent-contract.ts";

test("routes a designed infographic brief to motion graphics", async () => {
  const seen = [];
  const result = await classifyProjectIntentWith("Explain how solar panels work with a narrated infographic.", async prompt => {
    seen.push(prompt);
    return { kind: "motion_graphics", clarifyingQuestion: "" };
  });
  assert.equal(result.kind, "motion_graphics");
  assert.equal(seen.length, 1);
});

test("keeps acted scene and narration projects in the existing video workflow", async () => {
  for (const kind of ["scene", "idea", "narration"]) {
    const result = await classifyProjectIntentWith("A brief", async () => ({ kind, clarifyingQuestion: "" }));
    assert.equal(result.kind, kind);
  }
});

test("asks a single question when format is unclear", async () => {
  const result = await classifyProjectIntentWith("Make a video about my company", async () => ({ kind: "unclear", clarifyingQuestion: "" }));
  assert.equal(result.kind, "unclear");
  assert.match(result.clarifyingQuestion, /motion graphics or generated video footage/);
});

test("validates prompt length before classification", async () => {
  await assert.rejects(() => classifyProjectIntentWith(" ", async () => { throw new Error("should not run"); }), /Add a brief/);
  await assert.rejects(() => classifyProjectIntentWith("x".repeat(52_001), async () => { throw new Error("should not run"); }), /50,000 characters/);
});
