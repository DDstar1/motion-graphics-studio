import test from "node:test";
import assert from "node:assert/strict";
import { dialogueTempo, dialogueTurns } from "../src/lib/dialogue-turns.ts";
import { dialogueMuteRanges } from "../src/lib/background-sounds.ts";

const word = (speaker_id, start, end, text) => ({ type: "word", speaker_id, start, end, text });

test("consecutive words group into natural turns without combining repeated speakers", () => {
  const turns = dialogueTurns([
    word("A", .1, .3, "Actual"), word("A", .4, .7, "speech."),
    word("B", .8, 1, "Reply."), word("A", 1.2, 1.4, "Again."),
  ], 2);
  assert.deepEqual(turns.map(({ speaker, start, end, text }) => [speaker, start, end, text]), [
    ["A", .1, .7, "Actual speech."], ["B", .8, 1, "Reply."], ["A", 1.2, 1.4, "Again."],
  ]);
});

test("overlap, unidentified speakers, audio events and out-of-range words are handled safely", () => {
  const turns = dialogueTurns([
    word("A", .1, .6, "First"), word("B", .5, .7, "overlap"),
    { type: "audio_event", text: "music", start: .7, end: 1 },
    word("", 1, 1.2, "unknown"), word("A", 2, 3, "outside"),
  ], 2);
  assert.equal(turns.length, 3);
  assert.ok(turns.every(turn => turn.unsafe));
  assert.equal(dialogueTempo(2, 2.2), 1.1);
  assert.equal(dialogueTempo(2, 2.4), null);
});

test("moving or muting converted dialogue suppresses native speech only at the source region", () => {
  const sound = { id: "turn", kind: "dialogue", clipId: "clip", start: 1, end: 2 };
  const placement = { id: "placement", soundId: "turn", start: 3, duration: 1, volume: 0 };
  assert.deepEqual(dialogueMuteRanges([placement], [sound], "clip"), [{ start: 1, end: 2 }]);
  assert.deepEqual(dialogueMuteRanges([], [sound], "clip"), []);
  assert.deepEqual(dialogueMuteRanges([placement], [sound], "other"), []);
});
