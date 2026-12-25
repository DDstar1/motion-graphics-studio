import { test } from "node:test";
import assert from "node:assert/strict";
import { dialogueSpeakerIds, withDialogueSpeakers } from "../src/lib/dialogue-speakers.ts";

const kemi = { id: "11111111-1111-4111-8111-111111111111", name: "kemi", slug: "kemi" };
const damilare = { id: "22222222-2222-4222-8222-222222222222", name: "damilare", slug: "damilare" };
const mansion = { id: "33333333-3333-4333-8333-333333333333", name: "damilares_mansion", slug: "damilares_mansion" };
const all = [kemi, damilare, mansion];
const ids = all.map(reference => reference.id);

test("each line's speaker is the reference named right before it", () => {
  const prompt = "In @damilares_mansion, Damilare speaks in a stern voice: <d>[English] Never ask about my past.</d> Kemi asks: <d>[English] Why are you hiding things from me?</d> Damilare answers coldly: <d>[English] Just obey me.</d>";
  assert.deepEqual(dialogueSpeakerIds(prompt, all, ids), [damilare.id, kemi.id]);
});

test("an off-screen speaker missing from the clip is appended without moving picture labels", () => {
  const prompt = "<Picture 1> stands alone at the door. From off-screen, @damilare calls: <d>[English] Come back to bed.</d>";
  const clip = [kemi.id, mansion.id];
  const speakers = dialogueSpeakerIds(prompt, all, ids, clip);
  assert.deepEqual(speakers, [damilare.id]);
  assert.deepEqual(withDialogueSpeakers(clip, speakers), [kemi.id, mansion.id, damilare.id]);
});

test("picture labels identify speakers, and silent clips add nobody", () => {
  assert.deepEqual(dialogueSpeakerIds("<Picture 2> whispers: <d>[English] Quiet.</d>", all, ids, [mansion.id, kemi.id]), [kemi.id]);
  assert.deepEqual(dialogueSpeakerIds("Kemi walks through @damilares_mansion in silence.", all, ids), []);
  // A reference that isn't in the project is never attached.
  assert.deepEqual(dialogueSpeakerIds("Kemi asks: <d>[English] Who?</d>", all, [damilare.id]), []);
});

test("a clip never grows past nine references", () => {
  const full = Array.from({ length: 9 }, (_, index) => `ref-${index}`);
  assert.equal(withDialogueSpeakers(full, [kemi.id]).length, 9);
});
