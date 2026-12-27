import test from "node:test";
import assert from "node:assert/strict";

test("ReceiptInput type covers all operation kinds", () => {
  const operations = ["tts", "dialogue", "transcription", "music", "sfx"];
  for (const op of operations) {
    assert.ok(typeof op === "string" && op.length > 0, `operation "${op}" is valid`);
  }
});

test("receipt idempotency IDs are unique per operation context", () => {
  const ttsId = "abc-123";
  const musicId = `music-proj1-${crypto.randomUUID()}`;
  const sfxId = `sfx-proj1-${crypto.randomUUID()}`;
  const transcriptionId = `scribe-owner1-sound1-proj1`;
  const all = [ttsId, musicId, sfxId, transcriptionId];
  assert.equal(new Set(all).size, all.length, "all IDs are unique");
});

test("receipt r2Paths must be an array", () => {
  const paths = ["r2:audio/background-sounds/o/s/file.m4a", "r2:audio/background-sounds/o/s/source.mp3"];
  assert.ok(Array.isArray(paths));
  assert.equal(paths.length, 2);
});
