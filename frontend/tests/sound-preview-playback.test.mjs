import test from 'node:test';
import assert from 'node:assert/strict';
import { SoundPreviewPlayback, soundPreviewError } from '../src/lib/sound-preview-playback.ts';

const flush = () => new Promise(resolve => setImmediate(resolve));
function audioFixture() {
  const requests = [];
  const audio = { paused: true, error: null, loads: 0, pauses: 0,
    play() { audio.paused = false; return new Promise((resolve, reject) => requests.push({ resolve, reject })); },
    pause() { audio.paused = true; audio.pauses++; },
    load() { audio.error = null; audio.loads++; },
  };
  return { audio, requests, playback: new SoundPreviewPlayback(audio) };
}

test('preview retry resets a failed media load before playing the same URL', async () => {
  const { audio, requests, playback } = audioFixture();
  audio.error = { code: 4 };
  const failures = [];
  playback.prime(failure => failures.push(failure));
  assert.equal(audio.loads, 1);
  requests[0].resolve(); await flush();
  assert.equal(audio.paused, true);
  playback.play(failure => failures.push(failure));
  requests[1].resolve(); await flush();
  assert.equal(audio.paused, false);
  assert.deepEqual(failures, []);
});

test('a late rejection after changing settings cannot stop a new preview', async () => {
  const { requests, playback } = audioFixture(); const failures = [];
  playback.prime(failure => failures.push(failure));
  playback.pause();
  playback.prime(failure => failures.push(failure));
  requests[0].reject(new DOMException('old request', 'NotSupportedError')); await flush();
  assert.equal(playback.priming, true);
  assert.deepEqual(failures, []);
  requests[1].resolve(); await flush();
  assert.equal(playback.priming, false);
});

test('an old successful unlock cannot pause a newer playing attempt', async () => {
  const { audio, requests, playback } = audioFixture();
  playback.prime(assert.fail);
  playback.pause();
  playback.prime(assert.fail);
  requests[1].resolve(); await flush();
  playback.play(assert.fail); requests[2].resolve(); await flush();
  requests[0].resolve(); await flush();
  assert.equal(audio.paused, false);
});

test('frame updates issue only one play while an attempt is pending', async () => {
  const { requests, playback } = audioFixture();
  playback.play(assert.fail); playback.play(assert.fail);
  assert.equal(requests.length, 1);
  requests[0].resolve(); await flush();
});

test('intentional interruptions are ignored and current playback failures are reported', async () => {
  const { requests, playback } = audioFixture(); const failures = [];
  playback.prime(failure => failures.push(failure));
  requests[0].reject({ name: 'AbortError' }); await flush();
  assert.deepEqual(failures, []);
  playback.prime(failure => failures.push(failure));
  const failure = new DOMException('denied', 'NotAllowedError');
  requests[1].reject(failure); await flush();
  assert.deepEqual(failures, [failure]);
});

test('error messages distinguish browser blocking from load failures without leaking URLs', () => {
  assert.equal(soundPreviewError({ name: 'AbortError' }), null);
  assert.match(soundPreviewError({ name: 'NotAllowedError' }), /browser blocked/);
  assert.match(soundPreviewError({ name: 'NotSupportedError' }), /could not load/);
  assert.match(soundPreviewError({ name: 'NetworkError' }), /connection/);
  assert.doesNotMatch(soundPreviewError(new Error('https://private.example/?signature=secret')), /private|signature|secret/);
});
