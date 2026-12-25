import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import ts from "typescript";
import { dialogueMuteRanges } from "../src/lib/background-sounds.ts";
import { subtitlesSchema } from "../src/lib/subtitles.ts";

const source = "r2:videos/owner/project/clip/original.mp4";
const mixed = "r2:videos/owner/project/edits/clip/mixed.mp4";
const subtitles = { enabled: true, position: "bottom", portrait: false,
  cues: [{ id: "caption", start: 0.2, end: 1, text: "Good morning." }] };
const placements = ["voice", "music"].map(soundId => ({
  id: soundId, soundId, start: 0.2, duration: 0.8, sourceOffset: 0, volume: 1, fadeIn: 0, fadeOut: 0,
}));
const clip = { id: "clip", project_id: "project", video_url: source, soundtrack_override: null, subtitles_override: null };
const project = { project_kind: "scene", default_soundtrack: "elevenlabs", playback_subtitles: null, default_subtitles: true };
const edit = { source_path: source, storage_path: mixed, revision: "v1",
  removed: [{ start: 1, end: 2 }], background_sounds: placements, subtitles };

async function fixture() {
  const calls = [];
  const files = new Set();
  const sounds = placements.map(({ soundId }) => ({ id: soundId, storage_path: soundId, duration: 1 }));
  const deps = {
    "../background-sounds.ts": { dialogueMuteRanges },
    "../elevenlabs.ts": { generatedAudioDetails: path => path === "voice"
      ? { kind: "dialogue", clipId: clip.id, start: 0.2, end: 1 } : { kind: "upload" } },
    "../subtitles.ts": { subtitlesSchema },
    "./edit-video.ts": { editVideoFile: async (input, removed, audio, muteOriginal, options) => {
      calls.push({ input, removed, audio, muteOriginal, options }); return { bytes: new Uint8Array([1]) };
    } },
    "./subtitles.ts": { clipSubtitles: async () => ({ clip, state: "ready", settings: subtitles }) },
    "./video-storage.ts": {
      isR2Video: path => path.startsWith("r2:videos/"),
      r2VideoPath: path => `r2:videos/${path}`,
      downloadVideo: async (_db, path) => path,
      downloadMediaBounded: async path => path,
      uploadMediaOnce: async path => files.add(path),
      videoSize: async path => { if (!files.has(path)) throw Object.assign(new Error("Missing"), { name: "NotFound" }); return 1; },
    },
  };
  const { outputText } = ts.transpileModule(await readFile(new URL("../src/lib/server/clip-playback.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  const code = outputText.replace(/import "server-only";/g, "")
    .replace(/import (\{[^;]+\}) from "(\.[^"]+)";/g, (_match, names, path) => `const ${names}=deps[${JSON.stringify(path)}];`)
    .replace(/import \{ createHash \} from "node:crypto";/, "").replaceAll("export ", "");
  const find = new Function("deps", "createHash", code + "\nreturn findClipPlayback;")(deps, createHash);
  const db = { from: () => ({ select: () => ({ eq: () => ({ eq: () => ({
    in: async (_column, ids) => ({ data: sounds.filter(sound => ids.includes(sound.id)) }),
  }) }) }) }) };
  return { find: (clipRow, projectRow, saved, selection) => find(db, "owner", clipRow, projectRow, saved, selection), calls };
}

test("clip overrides win and MiniMax keeps trims and music while disabling dialogue and captions", async () => {
  const { find, calls } = await fixture();
  const playback = await find({ ...clip, soundtrack_override: "minimax", subtitles_override: false }, project, edit);
  assert.notEqual(playback.path, mixed);
  await Promise.all([playback.prepare(), playback.prepare()]);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].removed, edit.removed);
  assert.deepEqual(calls[0].audio.map(sound => sound.placement.soundId), ["music"]);
  assert.equal(calls[0].options.subtitles, undefined);
  assert.deepEqual(calls[0].options.muteRanges, []);
  assert.equal(edit.background_sounds.length, 2);
  assert.equal(await playback.isPrepared(), true);
});

test("story defaults, live choices and older disabled subtitles preserve the saved edit", async () => {
  const { find, calls } = await fixture();
  assert.deepEqual(await find(clip, project, edit), { path: mixed });
  const older = { ...edit, subtitles: { ...subtitles, enabled: false } };
  assert.deepEqual(await find(clip, project, older), { path: mixed });
  const enabled = await find(clip, { ...project, playback_subtitles: true }, older);
  await enabled.prepare();
  assert.deepEqual(calls[0].audio.map(sound => sound.placement.soundId), ["voice", "music"]);
  assert.equal(calls[0].options.subtitles.enabled, true);
  assert.equal(older.subtitles.enabled, false);
  assert.deepEqual(await find(clip, { ...project, playback_subtitles: true }, older, { subtitles: false }), { path: mixed });
});

test("subtitle playback uses current render timing and ignores outdated video edits", async () => {
  const { find, calls } = await fixture();
  const playback = await find(clip, { ...project, playback_subtitles: true },
    { ...edit, source_path: "r2:videos/old-render.mp4" });
  await playback.prepare();
  assert.equal(calls[0].input, source);
  assert.deepEqual(calls[0].audio, []);
  assert.deepEqual(calls[0].removed, []);
  assert.equal(calls[0].options.subtitles.cues[0].text, "Good morning.");
});
