import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSoundPlacements, backgroundSoundGain, originalToEditedTime, editedToOriginalTime } from '../src/lib/background-sounds.ts';

const soundId = '2a17c28c-45bd-49c4-a371-50912581c771';
const placement = (overrides = {}) => ({ id: '9e56cd26-005a-43e9-b9ef-5b6f93b71857', soundId, start: 1,
  sourceOffset: 2, duration: 3, volume: 0.4, fadeIn: 0.5, fadeOut: 1, ...overrides });

test('placements must fit both the edited video and the selected source recording', () => {
  const sourceLengths = new Map([[soundId, 5]]);
  assert.deepEqual(normalizeSoundPlacements([placement()], 4, sourceLengths), [placement()]);
  assert.deepEqual(normalizeSoundPlacements([], 4, new Map()), []);
  for (const invalid of [placement({ start: 2 }), placement({ sourceOffset: 3 }), placement({ volume: 1.1 }),
    placement({ duration: 0 }), placement({ sourceOffset: -1 }), placement({ start: NaN }),
    placement({ fadeIn: 2.1, fadeOut: 1 }), placement({ fadeOut: Infinity }), placement({ id: 'bad' })]) {
    assert.throws(() => normalizeSoundPlacements([invalid], 4, sourceLengths));
  }
  assert.throws(() => normalizeSoundPlacements([placement()], 4, new Map()), /unavailable/);
  assert.throws(() => normalizeSoundPlacements([placement(), placement()], 4, sourceLengths), /unique/);
  assert.throws(() => normalizeSoundPlacements(Array(21).fill(placement()), 4, sourceLengths), /20/);
});

test('multiple placements may overlap and reuse a sound, but each needs its own identifier', () => {
  const second = placement({ id: '90f918f8-5096-4f26-b632-5669604f1324', start: 1.5, volume: 0.2 });
  assert.equal(normalizeSoundPlacements([placement(), second], 5).length, 2);
  assert.throws(() => normalizeSoundPlacements([placement(), placement({ id: placement().id.toUpperCase() })], 5), /unique/);
});

test('preview envelope applies only placement gain, with linear fades and silence outside its range', () => {
  const sound = placement();
  assert.equal(backgroundSoundGain(sound, 0.9), 0);
  assert.equal(backgroundSoundGain(sound, 1), 0);
  assert.equal(backgroundSoundGain(sound, 1.25), 0.2);
  assert.equal(backgroundSoundGain(sound, 2), 0.4);
  assert.equal(backgroundSoundGain(sound, 3.5), 0.2);
  assert.equal(backgroundSoundGain(sound, 4), 0);
  assert.equal(backgroundSoundGain(sound, NaN), 0);
  assert.equal(backgroundSoundGain(placement({ fadeIn: 0, fadeOut: 0 }), 1), 0.4);
  assert.equal(backgroundSoundGain(placement({ volume: 0 }), 2), 0);
});

test('sound timing follows edited playback when the preview skips removed sections', () => {
  const cuts = [{ start: 0, end: 1 }, { start: 3, end: 5 }, { start: 9, end: 10 }];
  assert.equal(originalToEditedTime(0.5, cuts, 10), 0);
  assert.equal(originalToEditedTime(2, cuts, 10), 1);
  assert.equal(originalToEditedTime(4, cuts, 10), 2);
  assert.equal(originalToEditedTime(6, cuts, 10), 3);
  assert.equal(originalToEditedTime(10, cuts, 10), 6);
  assert.equal(editedToOriginalTime(0, cuts, 10), 1);
  assert.equal(editedToOriginalTime(2, cuts, 10), 5);
  assert.equal(editedToOriginalTime(3, cuts, 10), 6);
  assert.equal(editedToOriginalTime(6, cuts, 10), 9);
});
