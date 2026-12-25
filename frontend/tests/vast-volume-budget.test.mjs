import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileVastVolumeBudget, reserveVastModelVolume, summarizeVastVolumeBudget,
  parseVastVolumeBudgetState, reconcileVastInstanceStorage, reconcileLiveVastStorageBudget, retainVastModelInstance,
  VAST_VOLUME_BUDGET_HOURS } from '../src/lib/vast-volume-budget.ts';
import { vastModelVolumeLabel } from '../src/lib/vast-model-volume-policy.ts';

const empty = () => ({ version: 1, known: {}, reservations: {} });
const owned = (id, monthly, extra = {}) => ({ id, storage_total_cost: monthly / 744, ...extra });
const reservation = (machine, monthly, extra = {}) => ({ profile: 'standard', machineId: machine,
  label: vastModelVolumeLabel('standard', machine), sizeGb: 80, hourlyUsd: monthly / 744,
  requestedAt: 1_000, requestMayHaveStarted: true, ...extra });

test('all owned volume costs count, including busy, offline, unrelated and other-fidelity volumes', () => {
  const state = reconcileVastVolumeBudget(empty(), [owned(1, 10, { instances: [99] }),
    owned(2, 5, { status: 'offline' }), owned(3, 7, { label: 'other_application' })], 1_000);
  const budget = summarizeVastVolumeBudget(state);
  assert.equal(VAST_VOLUME_BUDGET_HOURS, 744);
  assert.equal(budget.projected_monthly_usd, 22);
  assert.equal(budget.remaining_monthly_usd, 13);
});

test('the exact $35 limit is allowed but even a micro-dollar above it is refused', () => {
  const state = reconcileVastVolumeBudget(empty(), [owned(1, 11)], 1_000);
  assert.equal(reserveVastModelVolume(state, reservation(2, 24)), true);
  assert.equal(summarizeVastVolumeBudget(state).projected_monthly_usd, 35);
  assert.equal(reserveVastModelVolume(state, reservation(3, .000001)), false);
});

test('Standard and Enhanced share pending reservations rather than separate allowances', () => {
  const state = empty();
  assert.equal(reserveVastModelVolume(state, reservation(1, 20)), true);
  assert.equal(reserveVastModelVolume(state, reservation(2, 20,
    { profile: 'enhanced', label: vastModelVolumeLabel('enhanced', 2), sizeGb: 120 })), false);
  assert.equal(reserveVastModelVolume(state, reservation(1, 20)), false, 'A repeated request cannot reserve twice');
});

test('unknown creation outcomes retain their allowance without expiring or disappearing with stale inventory', () => {
  const state = reconcileVastVolumeBudget(empty(), [owned(1, 10)], 1_000);
  reserveVastModelVolume(state, reservation(2, 20));
  const later = reconcileVastVolumeBudget(state, [], 365 * 86_400_000, true);
  assert.equal(summarizeVastVolumeBudget(later).projected_monthly_usd, 30);
  assert.equal(reserveVastModelVolume(later, reservation(3, 10)), false);
});

test('a reservation confirmed by provider identity is counted once at the actual storage price', () => {
  const state = empty(), hold = reservation(2, 20);
  reserveVastModelVolume(state, hold);
  const confirmed = reconcileVastVolumeBudget(state, [owned(50, 19, { label: hold.label, machine_id: 2, disk_space: 80 })], 2_000);
  const budget = summarizeVastVolumeBudget(confirmed);
  assert.equal(confirmed.reservations[hold.label].volumeId, 50);
  assert.equal(budget.projected_monthly_usd, 19);
  assert.equal(budget.pending_allocations, 0);
  assert.equal(reconcileVastVolumeBudget(confirmed, [], 3_000).known['50'].hourlyUsd, 19 / 744);
});

test('a new lease releases only allocations which provably never reached a provider request', () => {
  const state = empty();
  reserveVastModelVolume(state, reservation(1, 10, { requestMayHaveStarted: false }));
  reserveVastModelVolume(state, reservation(2, 15));
  const after = reconcileVastVolumeBudget(state, [], 2_000, true);
  assert.equal(Object.keys(after.reservations).length, 1);
  assert.equal(summarizeVastVolumeBudget(after).projected_monthly_usd, 15);
});

test('unknown prices, duplicate identities and corrupted saved state cannot authorize spending', () => {
  for (const rows of [[{ id: 1, storage_total_cost: null }], [owned(1, 2), owned(1, 2)], [owned(0, 2)]])
    assert.throws(() => reconcileVastVolumeBudget(empty(), rows, 1_000));
  assert.throws(() => parseVastVolumeBudgetState({ version: 1, known: { '1': { hourlyUsd: -1, lastSeenAt: 1 } }, reservations: {} }));
  assert.throws(() => summarizeVastVolumeBudget(empty(), 36));
});

const disk = (id, monthly = 16.533333333, extra = {}) => ({ id, machine_id: 10 + id,
  label: 'clipweave-minimax-h3:38350:48221', disk_space: 80, storage_total_cost: monthly / 744,
  actual_status: 'exited', ...extra });

test('retained instance disks share the volume cap and are charged once across wake and missing inventory', () => {
  let state = reconcileVastVolumeBudget(empty(), [owned(1, 10)], 1_000);
  state = reconcileVastInstanceStorage(state, [disk(2)], 1_000);
  assert.equal(retainVastModelInstance(state, disk(2), 2_000), true);
  assert.equal(retainVastModelInstance(state, disk(2), 3_000), true);
  assert.equal(summarizeVastVolumeBudget(state).retained_instances, 1);
  assert.equal(summarizeVastVolumeBudget(state).projected_monthly_usd, 26.533334);
  assert.equal(reserveVastModelVolume(state, reservation(3, 10)), false);
  state = reconcileVastInstanceStorage(state, [disk(2, 16.533333333, { actual_status: 'running' })], 4_000);
  state = reconcileVastInstanceStorage(state, [], 5_000);
  assert.equal(summarizeVastVolumeBudget(state).projected_monthly_usd, 26.533334);
});

test('cache admission uses conservative storage-only rates and rejects a third cache over the cap', () => {
  const state = empty();
  const worker = disk(1, 1, { storage_cost: .2, dph_total: 99 });
  assert.equal(retainVastModelInstance(state, worker, 1_000), true);
  assert.equal(summarizeVastVolumeBudget(state).projected_monthly_usd, 16.533334);
  assert.equal(retainVastModelInstance(state, disk(2), 2_000), true);
  assert.equal(retainVastModelInstance(state, disk(3), 3_000), false);
  assert.equal(summarizeVastVolumeBudget(state).projected_monthly_usd, 33.066668);
});

test('unknown stopped-disk prices block spending and changed identities cannot replace a cache commitment', () => {
  assert.throws(() => reconcileVastInstanceStorage(empty(), [disk(1, 0, { storage_total_cost: null })], 1_000));
  const state = empty(); retainVastModelInstance(state, disk(1, 20), 1_000);
  assert.throws(() => reconcileVastInstanceStorage(state, [disk(1, 20, { machine_id: 99 })], 2_000));
  assert.equal(retainVastModelInstance(state, disk(1, 40), 3_000), true, 'Price changes protect existing caches and block new ones');
  assert.equal(retainVastModelInstance(state, disk(2, 1), 4_000), false);
});

test('live API holdings replace stale notes while unknown purchase outcomes remain reserved',()=>{
 const old=reconcileVastVolumeBudget(empty(),[owned(7,15)],1_000);
 old.instances={'44':{hourlyUsd:16/744,lastSeenAt:1000,machineId:10,sizeGb:80,label:'old-disk',retained:true}};
 old.reservations[reservation(2,10).label]=reservation(2,10,{volumeId:9});
 old.reservations[reservation(3,5).label]=reservation(3,5);
 const live=reconcileLiveVastStorageBudget(old,[owned(8,7)],[],1_000_000);
 assert.deepEqual(Object.keys(live.known),['8']);assert.deepEqual(live.instances,{});
 assert.equal(live.reservations[reservation(2,10).label],undefined);
 assert.ok(live.reservations[reservation(3,5).label]);
 assert.equal(summarizeVastVolumeBudget(live).projected_monthly_usd,12);
 assert.ok(old.instances['44'],'Reconciliation does not mutate a prior snapshot');
 assert.throws(()=>reconcileLiveVastStorageBudget(old,[{id:8}],[],2_000),/pricing/);
});

test('a recent confirmed purchase keeps a short visibility receipt while unknown outcomes never expire',()=>{
 const state=empty(),recent=reservation(2,10,{requestedAt:1_000,volumeId:9}),unknown=reservation(3,5);
 state.reservations[recent.label]=recent;state.reservations[unknown.label]=unknown;
 const brief=reconcileLiveVastStorageBudget(state,[],[],5_000);
 assert.ok(brief.reservations[recent.label]);
 const later=reconcileLiveVastStorageBudget(brief,[],[],200_000);
 assert.equal(later.reservations[recent.label],undefined);
 assert.ok(later.reservations[unknown.label]);
});
