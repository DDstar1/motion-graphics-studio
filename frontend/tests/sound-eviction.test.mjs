import test from "node:test";
import assert from "node:assert/strict";
import { soundObjectPaths } from "../src/lib/server/sound-paths.ts";

const root = "r2:audio/background-sounds/o/s/";

test("a freed narration removes its audio, source, timing and manifest", () => {
  const paths = soundObjectPaths({ id: "s", storage_path: `${root}elevenlabs-narration-p.m4a`, upload_path: "r2:audio/background-uploads/o/s/source" });
  for (const name of ["elevenlabs-narration-p.m4a", "source.mp3", "alignment.json", "narration-manifest.json", "elevenlabs-source.mp3"])
    assert.ok(paths.includes(root + name), name);
  assert.ok(paths.includes("r2:audio/background-uploads/o/s/source.part-8"));
  assert.equal(new Set(paths).size, paths.length);
});

test("an uploaded sound removes only its own files", () => {
  const paths = soundObjectPaths({ id: "s", storage_path: `${root}s.m4a`, upload_path: null });
  assert.deepEqual(paths, [`${root}s.m4a`]);
});
