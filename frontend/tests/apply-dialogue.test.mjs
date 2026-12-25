import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";
import * as audio from "../src/lib/elevenlabs.ts";
import * as placements from "../src/lib/background-sounds.ts";
import * as cuts from "../src/lib/video-edits.ts";
import * as ids from "../src/lib/server/elevenlabs-id.ts";

test("delivery merges ready dialogue into the current edit and retries a revision conflict without duplicating tracks", async () => {
  const owner = "owner";
  const clipId = "52ebd775-59e5-4f96-95fd-61eb7a0cb1e8";
  const clip = { id: clipId, project_id: "project", video_url: "r2:videos/latest.mp4" };
  const music = { id: "music", soundId: "music", start: 0, duration: 1 };
  let edit = { revision: "previous", original_duration: 10, removed: [{ start: 2, end: 3 }], background_sounds: [music], subtitles: { enabled: false } };
  const settings = edit.subtitles;
  const rows = [
    { id: "dialogue", storage_path: `audio/dialogue-${clipId}-1000-4000.m4a`, duration: 3 },
    { id: "music", storage_path: "audio/music.m4a", duration: 1 },
  ];
  const writes = [];
  let accepted = false;
  const globals = "apply-dialogue-fixture";
  const mocks = {
    "./admin.ts": { adminClient: () => ({ from: table => {
      assert.equal(table, "comfyTR_background_sounds");
      const query = { select: () => query, eq: () => query,
        in: async (_field, values) => ({ data: rows.filter(row => values.includes(row.id)), error: null }) };
      return query;
    } }) },
    "./subtitles.ts": { clipSubtitles: async () => ({ clip, edit, state: "ready", settings }),
      saveClipSoundEdit: async (...args) => { writes.push(args); return accepted; } },
    "../elevenlabs.ts": audio,
    "../background-sounds.ts": placements,
    "../video-edits.ts": cuts,
    "./elevenlabs-id.ts": ids,
    "./video-processor.ts": { processorEnabled: () => false },
  };
  const source = await readFile(new URL("../src/lib/server/apply-dialogue.ts", import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
    .replace('import "server-only";', "")
    .replace(/import\s+(\{[^;]+?\})\s+from\s+"([^"]+)";/g, (_statement, bindings, specifier) => {
      assert.ok(Object.hasOwn(mocks, specifier));
      return `const ${bindings} = globalThis[${JSON.stringify(globals)}][${JSON.stringify(specifier)}];`;
    });
  globalThis[globals] = mocks;
  try {
    const { applyClipDialogue } = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
    assert.equal(await applyClipDialogue(owner, clipId, "r2:videos/old.mp4", ["dialogue"]), "superseded");
    assert.equal(writes.length, 0);
    assert.equal(await applyClipDialogue(owner, clipId, clip.video_url, ["dialogue"]), "retry");
    const [, , revision, removed, merged, , subtitles] = writes[0];
    assert.equal(revision, edit.revision);
    assert.deepEqual(removed, edit.removed);
    assert.equal(subtitles, settings);
    assert.equal(merged[0], music);
    assert.deepEqual(merged.slice(1).map(({ soundId, start, sourceOffset, duration }) => ({ soundId, start, sourceOffset, duration })), [
      { soundId: "dialogue", start: 1, sourceOffset: 0, duration: 1 },
      { soundId: "dialogue", start: 2, sourceOffset: 2, duration: 1 },
    ]);
    accepted = true;
    assert.equal(await applyClipDialogue(owner, clipId, clip.video_url, ["dialogue"]), "saved");
    assert.deepEqual(writes[1][4], merged);
    edit = { ...edit, revision: "applied", background_sounds: merged };
    assert.equal(await applyClipDialogue(owner, clipId, clip.video_url, ["dialogue"]), "unchanged");
    assert.equal(writes.length, 2);
  } finally {
    delete globalThis[globals];
  }
});
