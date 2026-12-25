import test from 'node:test';
import assert from 'node:assert/strict';
import { adjustSoundPlacement } from '../src/lib/background-sound-timeline.ts';
import { normalizeSoundPlacements } from '../src/lib/background-sounds.ts';

const soundId = '10000000-0000-4000-8000-000000000001';
const clip = { id: '20000000-0000-4000-8000-000000000002', soundId,
  start: 3, sourceOffset: 2, duration: 4, volume: .6, fadeIn: 1, fadeOut: 1 };

test('dragging the left edge trims the audio source while keeping the end fixed', () => {
  const trimmed = adjustSoundPlacement(clip, 'start', 4.5, 10, 20);
  assert.equal(trimmed.start, 4.5);
  assert.equal(trimmed.sourceOffset, 3.5);
  assert.equal(trimmed.duration, 2.5);
  assert.equal(trimmed.start + trimmed.duration, 7);
  assert.equal(trimmed.volume, .6);
  const extended = adjustSoundPlacement(clip, 'start', -10, 10, 20);
  assert.equal(extended.start, 1);
  assert.equal(extended.sourceOffset, 0);
  assert.equal(extended.start + extended.duration, 7);
});

test('the right edge respects both the video end and source audio length', () => {
  assert.equal(adjustSoundPlacement(clip, 'end', 50, 10, 20).duration, 7);
  assert.equal(adjustSoundPlacement(clip, 'end', 50, 10, 6).duration, 4);
  assert.equal(adjustSoundPlacement(clip, 'end', 0, 10, 20).duration, .01);
});

test('moving a sound preserves the chosen source recording and stays inside the video', () => {
  const moved = adjustSoundPlacement(clip, 'move', 30, 10, 20);
  assert.equal(moved.start, 6);
  assert.equal(moved.sourceOffset, 2);
  assert.equal(moved.duration, 4);
  assert.equal(adjustSoundPlacement(clip, 'move', -30, 10, 20).start, 0);
});

test('shortening sounds keeps fades valid without changing the volume', () => {
  const trimmed = adjustSoundPlacement(clip, 'end', 3.5, 10, 20);
  assert.equal(trimmed.duration, .5);
  assert.equal(trimmed.fadeIn, .25);
  assert.equal(trimmed.fadeOut, .25);
  assert.equal(trimmed.volume, clip.volume);
  assert.doesNotThrow(() => normalizeSoundPlacements([trimmed], 10, new Map([[soundId, 20]])));
});

test('dragging to either extreme always produces a saveable placement', () => {
  for (const action of ['move', 'start', 'end']) {
    for (const target of [-100, 0, .001, 1.23456, 3.99999, 9.999, 100]) {
      const next = adjustSoundPlacement(clip, action, target, 10, 20);
      assert.doesNotThrow(() => normalizeSoundPlacements([next], 10, new Map([[soundId, 20]])), `${action} ${target}`);
    }
  }
});

test('invalid pointer geometry leaves the placement unchanged', () => {
  assert.equal(adjustSoundPlacement(clip, 'start', NaN, 10, 20), clip);
  assert.equal(adjustSoundPlacement(clip, 'move', 3, 0, 20), clip);
});

test('a minimum-length sound remains valid at the exact end of a fractional timeline', () => {
  for (const total of [10, 10.13]) {
    const next = adjustSoundPlacement({ ...clip, duration: .01, fadeIn: 0, fadeOut: 0 }, 'move', 100, total, 20);
    assert.equal(next.duration, .01);
    assert.doesNotThrow(() => normalizeSoundPlacements([next], total, new Map([[soundId, 20]])));
  }
});
