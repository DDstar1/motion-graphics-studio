import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ffmpeg from 'ffmpeg-static';
import { normalizeBackgroundAudio, MAX_BACKGROUND_SOUND_BYTES } from '../src/lib/server/normalize-background-audio.ts';

const exec = promisify(execFile);
test('background sound validation creates a predictable stereo AAC file', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'clipweave-sound-test-'));
  try {
    const input = join(directory, 'tone.wav');
    await exec(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=22050:duration=1.5', input]);
    const source = await readFile(input), snapshot = Buffer.from(source);
    const result = await normalizeBackgroundAudio(source);
    assert.ok(Math.abs(result.duration - 1.5) < 0.05);
    assert.ok(result.bytes.length > 1000);
    assert.deepEqual(source, snapshot);
    assert.match(result.bytes.subarray(0, 40).toString('latin1'), /ftypM4A/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('background sound validation rejects oversized, empty, non-audio and playlist inputs', async () => {
  await assert.rejects(normalizeBackgroundAudio(new Uint8Array()), /25 MB/);
  await assert.rejects(normalizeBackgroundAudio(new Uint8Array(MAX_BACKGROUND_SOUND_BYTES + 1)), /25 MB/);
  await assert.rejects(normalizeBackgroundAudio(Buffer.from('not an audio file')), /could not be read/);
  await assert.rejects(normalizeBackgroundAudio(Buffer.from('#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\nhttps://example.invalid/secret.wav\n#EXT-X-ENDLIST\n')), /could not be read/);
});

test('background sound validation rejects clips longer than ten minutes after decoding', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'clipweave-sound-long-test-'));
  try {
    const input = join(directory, 'long.wav');
    await exec(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=8000:cl=mono', '-t', '601', input]);
    await assert.rejects(normalizeBackgroundAudio(await readFile(input)), /10 minutes/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
