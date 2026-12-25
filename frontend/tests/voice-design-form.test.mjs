import test from "node:test";
import assert from "node:assert/strict";
import { voiceDesignBlocker } from "../src/lib/voice-design-form.ts";

const ready = { configured: true, consent: true, name: "Narrator_Nigerian", description: "Warm, confident Nigerian English narrator.", text: "x".repeat(100) };

test("a 90-character preview script says how many characters are missing", () => {
  assert.equal(voiceDesignBlocker({ ...ready, text: "y".repeat(90) }),
    "Preview script needs 10 more characters (ElevenLabs requires at least 100).");
  assert.match(voiceDesignBlocker({ ...ready, text: "y".repeat(99) }), /needs 1 more character \(/);
});

test("other missing fields are named, and a complete form is allowed", () => {
  assert.equal(voiceDesignBlocker({ ...ready, name: " " }), "Add a voice name.");
  assert.match(voiceDesignBlocker({ ...ready, description: "short" }), /Voice description needs 15 more characters/);
  assert.equal(voiceDesignBlocker({ ...ready, consent: false }), "Tick the permission box to continue.");
  assert.equal(voiceDesignBlocker(ready), null);
});
