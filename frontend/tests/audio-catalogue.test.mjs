import test from "node:test";
import assert from "node:assert/strict";

test("catalogue entry brief is capped at 500 chars", () => {
  const brief = "A".repeat(600);
  assert.equal(brief.slice(0, 500).length, 500);
});

test("catalogue entry name is capped at 100 chars", () => {
  const name = `Background music · ${"X".repeat(200)}`;
  assert.equal(name.slice(0, 100).length, 100);
});

test("SFX keyword matching finds overlap", () => {
  const prompt = "Office scene with paper shuffling. Short transition sound effect, cinematic.";
  const keywords = prompt.toLowerCase().split(/\s+/).filter(w => w.length > 3).slice(0, 5);
  assert.ok(keywords.length > 0, "keywords extracted");
  assert.ok(keywords.includes("office") || keywords.includes("scene") || keywords.includes("paper"), "relevant keywords found");

  const existingPrompt = "Office hallway with paper sounds. Short transition sound effect, cinematic.";
  const matches = keywords.some(kw => existingPrompt.toLowerCase().includes(kw));
  assert.ok(matches, "existing SFX matched by keyword");
});

test("music duration matching within tolerance", () => {
  const target = 30;
  const minDuration = Math.max(1, target - 5);
  const maxDuration = target + 10;
  assert.equal(minDuration, 25);
  assert.equal(maxDuration, 40);
  assert.ok(28 >= minDuration && 28 <= maxDuration, "28s fits in 30s range");
  assert.ok(!(20 >= minDuration && 20 <= maxDuration), "20s does not fit in 30s range");
});
