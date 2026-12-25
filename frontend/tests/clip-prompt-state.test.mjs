import test from "node:test";
import assert from "node:assert/strict";
import { clipPromptState, clipsNeedingPrompt } from "../src/lib/clip-prompt-state.ts";

const ready = { id: "one", title: "A letter", description: "A letter on a table.", technicalPrompt: "integrated_multimodal_description: A letter on a table.", revision: 2 };

test("a saved reference or brief edit offers Update prompt instead of claiming it is running", () => {
  for (const patch of [{ pendingDescription: "Use the linked image." }, { requestedChange: "Use @letter as the visual reference." }, { continuityStale: true }]) {
    const state = clipPromptState({ ...ready, ...patch }, false);
    assert.equal(state.needsUpdate, true);
    assert.equal(state.label, "Update prompt");
    assert.doesNotMatch(state.message, /automatically|preparing|is updating/i);
  }
});

test("only an active job shows progress, and successful completion restores readiness", () => {
  assert.equal(clipPromptState(ready, true).label, "Updating prompt…");
  const completed = clipPromptState(ready, false);
  assert.equal(completed.needsUpdate, false);
  assert.equal(completed.message, "Prompt ready · revision 2");
});

test("missing prompts, failed updates and altered speech have a visible recovery action", () => {
  assert.equal(clipPromptState({ ...ready, technicalPrompt: "  " }, false).label, "Create prompt");
  assert.equal(clipPromptState(ready, false, "Provider unavailable").label, "Retry prompt update");
  assert.equal(clipPromptState({ ...ready, description: 'Mia says, “Hello.”' }, false).needsUpdate, true);
  assert.equal(clipPromptState({ ...ready, pendingDescription: "  ", requestedChange: " " }, false).needsUpdate, false);
});

test("bulk updates include a clip whose kept video is waiting to be replaced", () => {
  const clip = { id: "a", description: "A", technicalPrompt: "A", videoUrl: "v", continuityStale: true };
  assert.equal(clipsNeedingPrompt([{ ...clip, status: "validated" }]).length, 1);
  assert.equal(clipsNeedingPrompt([{ ...clip, status: "draft" }]).length, 1);
});
