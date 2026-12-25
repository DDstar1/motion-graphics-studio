import test from "node:test";
import assert from "node:assert/strict";
import { creativeProjectKind, projectKindLabel, storedProjectKind } from "../src/lib/project-kinds.ts";

test("the unified create-project kinds preserve the legacy database values", () => {
  assert.equal(storedProjectKind("book_scene"), "scene");
  assert.equal(storedProjectKind("original_idea"), "idea");
  assert.equal(storedProjectKind("narration"), "narration");
});

test("legacy and creator-facing kinds render the same labels", () => {
  assert.equal(creativeProjectKind("scene"), "book_scene");
  assert.equal(creativeProjectKind("book_scene"), "book_scene");
  assert.equal(projectKindLabel("idea"), "Original idea");
  assert.equal(projectKindLabel("narration"), "Narration");
  assert.equal(projectKindLabel("motion_graphics"), "Motion Graphics");
  assert.equal(storedProjectKind("motion_graphics"), "motion_graphics");
});
