import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import ffmpeg from 'ffmpeg-static';
import { editedMergePlan, mergeFingerprint } from '../src/lib/edited-merge-plan.ts';
import { editVideoFile } from '../src/lib/server/edit-video.ts';
import { mergeVideoFiles } from '../src/lib/server/merge-video.ts';

const exec = promisify(execFile);
const placement = {
  id: '825e7c20-1926-4474-9eca-647c1148aff7', soundId: '73960eeb-e918-43df-89aa-46f4bcd91737',
  start: 0.2, sourceOffset: 0, duration: 0.4, volume: 0.5, fadeIn: 0.05, fadeOut: 0.05,
};
const clip = (id, continues = false) => ({ id, status: 'validated', video_url: `r2:videos/${id}.mp4`, continues_previous: continues });
const edit = (changes = {}) => ({
  clip_id: 'a', source_path: 'r2:videos/a.mp4', original_duration: 1,
  removed: [], storage_path: 'r2:videos/a-edited.mp4', background_sounds: [placement], ...changes,
});

test('sound-only edits use the saved mix in partial and complete story exports', () => {
  const clips = [clip('a'), { ...clip('b', true), video_url: null }];
  const [source] = editedMergePlan(clips, [edit()]);
  assert.equal(source.editedSource, 'r2:videos/a-edited.mp4');
  assert.deepEqual(source.removed, []);
  assert.deepEqual(source.backgroundSounds, [placement]);
  assert.notDeepEqual(mergeFingerprint([source]), mergeFingerprint(editedMergePlan(clips, [])));
});

test('changing sound settings or its saved export invalidates the merged export cache', () => {
  const clips = [clip('a'), clip('b', true)];
  const fingerprint = change => mergeFingerprint(editedMergePlan(clips, [edit(change)]));
  const original = fingerprint({});
  for (const change of [
    { background_sounds: [{ ...placement, volume: 0.2 }] },
    { background_sounds: [{ ...placement, start: 0.3 }] },
    { background_sounds: [{ ...placement, fadeOut: 0.1 }] },
    { storage_path: 'r2:videos/a-new-mix.mp4' },
    { background_sounds: [] },
  ]) assert.notDeepEqual(fingerprint(change), original);
  assert.deepEqual(mergeFingerprint(editedMergePlan(clips, [])), clips.map(row => row.video_url));
});

test('stale sound edits are ignored and a missing saved mix never silently loses the audio', () => {
  assert.deepEqual(editedMergePlan([clip('a')], [edit({ source_path: 'r2:videos/previous.mp4' })]), [{ source: 'r2:videos/a.mp4', removed: [] }]);
  assert.throws(() => editedMergePlan([clip('a')], [edit({ storage_path: undefined })]), /background sounds again/);
});

test('legacy cumulative takes keep cut behavior and reject soundtracks that would be discarded', () => {
  const clips = [clip('a'), clip('b', true)].map(row => ({ ...row, video_url: `${row.id}.mp4` }));
  const earlier = edit({ source_path: 'a.mp4' });
  assert.throws(() => editedMergePlan(clips, [earlier]), /final clip/);
  const final = edit({ clip_id: 'b', source_path: 'b.mp4', storage_path: 'r2:videos/final-mix.mp4' });
  assert.equal(editedMergePlan(clips, [final])[0].editedSource, final.storage_path);
  assert.throws(() => editedMergePlan(clips, [final, { ...earlier, removed: [{ start: 0.7, end: 0.8 }], background_sounds: [] }]), /final clip/);
});

test('complete story audio retains the saved background sound at the chosen point', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'clipweave-sound-export-'));
  try {
    const original = [];
    for (const [index, color] of ['red', 'blue'].entries()) {
      const file = join(directory, `scene-${index}.mp4`);
      await exec(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=${color}:s=64x64:r=24`,
        '-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000', '-t', '1',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', file]);
      original.push(await readFile(file));
    }
    const soundFile = join(directory, 'sound.wav');
    await exec(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '1', soundFile]);
    const mixed = await editVideoFile(original[0], [], [{ placement, bytes: await readFile(soundFile), duration: 1 }]);
    const saved = new Map([['r2:videos/a.mp4', original[0]], ['r2:videos/b.mp4', original[1]], ['r2:videos/a-edited.mp4', mixed.bytes]]);
    const plan = editedMergePlan([clip('a'), clip('b', true)], [edit()]);
    const output = join(directory, 'story.mp4');
    await writeFile(output, await mergeVideoFiles(plan.map(item => saved.get(item.editedSource ?? item.source))));
    const pcmFile = join(directory, 'story.pcm');
    await exec(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', output, '-map', '0:a:0', '-ac', '1', '-ar', '48000', '-f', 'f32le', pcmFile]);
    const pcm = await readFile(pcmFile);
    function rms(start, end) {
      let total = 0;
      const first = Math.floor(start * 48000), last = Math.floor(end * 48000);
      for (let i = first; i < last; i++) total += pcm.readFloatLE(i * 4) ** 2;
      return Math.sqrt(total / (last - first));
    }
    assert.ok(rms(0.35, 0.5) > 0.02, 'the soundtrack remains audible in the merged story');
    assert.ok(rms(0.02, 0.1) < 0.001, 'the sound does not start early');
    assert.ok(rms(1.2, 1.5) < 0.001, 'the sound does not leak into the following clip');
  } finally { await rm(directory, { recursive: true, force: true }); }
});
