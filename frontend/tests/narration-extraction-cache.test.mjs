import test from "node:test";
import assert from "node:assert/strict";
import { extractionPath, stableNarrationExtraction } from "../src/lib/server/narration-extraction-cache.ts";

function memoryStore() {
  const files = new Map();
  return { files, read: async p => files.get(p) ?? null,
    create: async (p, v) => { if (files.has(p)) return false; files.set(p, v); return true; } };
}

test("the words shown for approval are the words used after approval", async () => {
  // The AI returned 1,731 characters first, then dropped a quoted line on the second call.
  const answers = [{ text: 'Ask, "What are your thoughts?" Then wait.', visuals: "v" }, { text: "Ask, Then wait.", visuals: "v" }];
  let calls = 0;
  const store = memoryStore();
  const extract = async () => answers[calls++];
  const estimate = await stableNarrationExtraction("o", "p", "story", extract, store);
  const approved = await stableNarrationExtraction("o", "p", " story ", extract, store);
  assert.equal(approved.text, estimate.text);
  assert.equal(calls, 1);
});

test("an edited prompt gets a fresh extraction", async () => {
  let calls = 0;
  const store = memoryStore();
  const extract = async () => ({ text: `take ${++calls}`, visuals: "" });
  await stableNarrationExtraction("o", "p", "first", extract, store);
  assert.equal((await stableNarrationExtraction("o", "p", "second", extract, store)).text, "take 2");
  assert.notEqual(extractionPath("o", "p", "first"), extractionPath("o", "p", "second"));
});

test("storage trouble falls back to extracting, and a racing save wins for both", async () => {
  const broken = { read: async () => { throw new Error("down"); }, create: async () => { throw new Error("down"); } };
  assert.equal((await stableNarrationExtraction("o", "p", "s", async () => ({ text: "fresh", visuals: "" }), broken)).text, "fresh");
  const store = memoryStore();
  store.read = async () => (store.files.size ? [...store.files.values()][0] : null);
  const racer = { ...store, read: (() => { let first = true; return async p => first ? (first = false, null) : store.files.get(p) ?? null; })(),
    create: async (p, v) => { store.files.set(p, { text: "saved by the other request", visuals: "" }); return false; } };
  assert.equal((await stableNarrationExtraction("o", "p", "s", async () => ({ text: "mine", visuals: "" }), racer)).text, "saved by the other request");
});
