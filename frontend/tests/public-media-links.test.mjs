import test from "node:test";
import assert from "node:assert/strict";
import { publicR2MediaUrl } from "../src/lib/media-links.ts";

test("images and audio resolve to permanent public URLs", () => {
  for (const prefix of ["references", "audio/references", "voices", "voice-references"])
    assert.equal(publicR2MediaUrl(`r2:${prefix}/owner/sample #1.wav`, "https://media.example.com"),
      `https://media.example.com/${prefix}/owner/sample%20%231.wav`);
});

test("dispatch objects and path traversal cannot become public media URLs", () => {
  for (const path of ["r2:dispatch/job.json", "r2:audio/../dispatch/job.json", "r2:references//face.png", "audio/voice.wav"])
    assert.throws(() => publicR2MediaUrl(path, "https://media.example.com"));
  assert.throws(() => publicR2MediaUrl("r2:references/face.png", "https://user:pass@media.example.com"));
});
