import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { directorResponseSchema, suggestedReferenceSchema } from "../src/lib/director-contract.ts";
import { uploadOnlySuggestion } from "../src/lib/reference-suggestions.ts";

const director = readFileSync(new URL("../src/lib/server/director.ts", import.meta.url), "utf8");

test("the Director must say whether each suggestion is generated or uploaded", () => {
  const clip = {
    title: "Register", description: "d", duration: 10, referenceIds: [], mode: "T2VA",
    technicalPrompt: "p", endState: "e", continuesPrevious: false,
    suggestedReferences: [{ name: "Weporta Registration Page", description: "Upload a screenshot of your registration page.", category: "Object" }],
  };
  assert.equal(directorResponseSchema.safeParse({ clips: [clip] }).success, false);
  clip.suggestedReferences[0].source = "upload";
  assert.equal(directorResponseSchema.safeParse({ clips: [clip] }).success, true);
});

test("saved suggestions from before the source field still load", () => {
  assert.equal(suggestedReferenceSchema.safeParse({ name: "Mina", description: "A girl", category: "Character" }).success, true);
  assert.equal(suggestedReferenceSchema.safeParse({ name: "Mina", description: "A girl", source: "screenshot" }).success, false);
});

test("only upload suggestions are treated as upload-only", () => {
  assert.equal(uploadOnlySuggestion({ source: "upload" }), true);
  assert.equal(uploadOnlySuggestion({ source: "generate" }), false);
  assert.equal(uploadOnlySuggestion({}), false);
});

test("the Director asks for real screenshots and stages them for a faithful Ref2VA copy", () => {
  for (const rule of [
    "REAL PRODUCTS AND INTERFACES", 'source "upload"', "Never suggest a generated screenshot",
    "fully_preserved", "verbatim in English double quotation marks", "too small or softly out of focus",
    "faces the camera straight on", "do not show scrolling, typing", "clean cut or a short fade",
    "do not\nshow an invented interface",
  ]) assert.ok(director.includes(rule), rule);
});

test("upload suggestions are never auto-generated", () => {
  const source = readFileSync(new URL("../src/lib/server/reference-auto-generate.ts", import.meta.url), "utf8");
  assert.match(source, /suggestedRefs = suggestedRefs\.filter\(reference => reference\.source !== "upload"\)/);
  assert.match(source, /if \(suggestion\.source === "upload"\)\s*throw/);
});
