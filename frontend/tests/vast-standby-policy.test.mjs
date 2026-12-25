import test from 'node:test';
import assert from 'node:assert/strict';
import { observeUnavailable, standbyUnavailableEligible,
  STANDBY_UNAVAILABLE_MAX_GAP_MS } from '../src/lib/vast-standby-policy.ts';

const identity = { instanceId: 11, machineId: 22, gpuIds: [44, 33] };
const observe = (previous, at, availability = 'unavailable', allocation = identity) =>
  observeUnavailable(previous, { availability, identity: allocation, at });

test('the first current exact-GPU unavailable observation is an immediate replacement candidate', () => {
  const first = observe(undefined, 1000);
  assert.equal(first.count, 1);
  assert.equal(standbyUnavailableEligible(first, identity, 1000), true);
  assert.equal(standbyUnavailableEligible(first, { ...identity, gpuIds: [33, 44] }, 1000), true);
  assert.equal(standbyUnavailableEligible(first, identity, 999), false, 'Future evidence is not current proof');
});

test('available or unknown observations discard prior unavailable evidence', () => {
  const first = observe(undefined, 0);
  for (const availability of ['available', 'unknown']) {
    const changed = observe(first, 600000, availability);
    assert.equal(changed, undefined);
    assert.equal(standbyUnavailableEligible(changed, identity, 600000), false);
  }
});

test('a changed allocation starts evidence for only that exact instance, machine and GPU set', () => {
  const first = observe(undefined, 0);
  for (const allocation of [{ ...identity, instanceId: 12 }, { ...identity, machineId: 23 },
    { ...identity, gpuIds: [45] }]) {
    const changed = observe(first, 600000, 'unavailable', allocation);
    assert.equal(changed.count, 1);
    assert.equal(standbyUnavailableEligible(changed, allocation, 600000), true);
    assert.equal(standbyUnavailableEligible(changed, identity, 600000), false);
  }
});

test('duplicate evidence stays idempotent; stale, future or malformed evidence cannot authorize replacement', () => {
  const first = observe(undefined, 1000);
  assert.deepEqual(observe(first, 1000), first);
  assert.equal(observe(first, first.lastAt + STANDBY_UNAVAILABLE_MAX_GAP_MS + 1).count, 1);
  assert.equal(observe(first, 0).count, 1);
  assert.equal(standbyUnavailableEligible(first, identity, first.lastAt + STANDBY_UNAVAILABLE_MAX_GAP_MS + 1), false);
  for (const allocation of [undefined, { ...identity, instanceId: 0 }, { ...identity, gpuIds: [] },
    { ...identity, gpuIds: [33, 33] }, { ...identity, gpuIds: [-1] }]) {
    assert.equal(observeUnavailable(first, { availability: 'unavailable', identity: allocation, at: 1000 }), undefined);
    assert.equal(standbyUnavailableEligible(first, allocation, 1000), false);
  }
  assert.equal(observe(first, Number.NaN), undefined);
  assert.equal(standbyUnavailableEligible({ ...first, count: 1.5 }, identity, 1000), false);
});
