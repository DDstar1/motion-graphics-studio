import test from "node:test";
import assert from "node:assert/strict";
import { suggestedReferenceCategory } from "../src/lib/reference-suggestions.ts";
import { directorResponseSchemaForReferences, suggestedReferenceSchema } from "../src/lib/director-contract.ts";

test("explicit suggested types override names and background descriptions", () => {
  for (const category of ["Character", "Location", "Object"]) {
    assert.equal(suggestedReferenceCategory({ name: "Bedroom", description: "A woman holding a key.", category }), category);
  }
});

test("legacy suggestions use subject names before scene details", () => {
  assert.equal(suggestedReferenceCategory({ name: "Animated pair of companions", description: "A room in a forest." }), "Character");
  assert.equal(suggestedReferenceCategory({ name: "Bedroom", description: "A woman standing near a bed." }), "Location");
  assert.equal(suggestedReferenceCategory({ name: "Silver key", description: "A man holds the key in his apartment." }), "Object");
  assert.equal(suggestedReferenceCategory({ name: "Elena", description: "Visual style: Realism. Photorealistic people.\nA quiet café with wooden tables." }), "Location");
  assert.equal(suggestedReferenceCategory(), "Character");
});

test("generation requires valid suggestion types while old saved suggestions remain readable", () => {
  const suggestion = { name: "Silver key", description: "A close-up of a worn silver key." };
  assert.equal(suggestedReferenceSchema.safeParse(suggestion).success, true);
  const clip = {
    title: "The key", description: "A key lies on the table.", duration: 10,
    referenceIds: [], mode: "T2VA", technicalPrompt: "A key.",
    endState: "The key remains still.", continuesPrevious: false,
    suggestedReferences: [suggestion],
  };
  const schema = directorResponseSchemaForReferences([]);
  assert.equal(schema.safeParse({ clips: [clip] }).success, false);
  for (const category of ["Character", "Location", "Object"]) {
    const result = schema.parse({ clips: [{ ...clip, suggestedReferences: [{ ...suggestion, category, source: "generate" }] }] });
    assert.equal(result.clips[0].suggestedReferences[0].category, category);
  }
  assert.equal(schema.safeParse({ clips: [{ ...clip, suggestedReferences: [{ ...suggestion, category: "Background", source: "generate" }] }] }).success, false);
});
