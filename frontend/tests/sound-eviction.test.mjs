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

test("uploaded narration includes narration-manifest.json", () => {
  const paths = soundObjectPaths({ id: "s", storage_path: `${root}uploaded-narration.m4a`, upload_path: null });
  assert.ok(paths.includes(`${root}narration-manifest.json`), "uploaded narration includes manifest");
});

test("dialogue sound includes provider source", () => {
  const paths = soundObjectPaths({ id: "s", storage_path: `${root}dialogue-clip1-0-5000.m4a`, upload_path: null });
  assert.ok(paths.includes(`${root}elevenlabs-source.mp3`), "dialogue includes provider source");
  assert.ok(!paths.includes(`${root}narration-manifest.json`), "dialogue does not include narration manifest");
});
