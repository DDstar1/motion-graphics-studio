import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVastHostHistory, rankVastOffers, vastStartupTiming } from '../src/lib/vast-host-ranking.ts';

const now = Date.parse('2026-10-25T14:00:00Z');
const iso = value => new Date(value).toISOString();
const options = { now, modelBytes: 56e9, diskGb: 80 };
const offer = (machine, extra = {}) => ({ id: machine, machine_id: machine, dph_total: .3,
  verified: true, reliability: .995, inet_down_cost: 0, storage_cost: .2, ...extra });
const success = (machine, extra = {}) => ({ id: `job-${machine}`, status: 'completed', render_profile: 'standard',
  completed_at: iso(now - 60_000), worker_metadata: { vast_worker: { instance_id: machine * 10, machine_id: machine } }, ...extra });
const histories = (jobs, events = [], profile = 'standard') => buildVastHostHistory(jobs, events, profile, now);
const winner = (offers, history) => rankVastOffers(offers, history, options)[0].machineId;
const timedSuccess = (machine, duration, extra = {}) => success(machine, {
  worker_metadata: { vast_worker: { instance_id: machine * 10, machine_id: machine }, vast_startup_timing: {
    kind: 'cold_start', source: 'provider_allocation', instance_id: machine * 10, machine_id: machine,
    started_at_ms: now - duration - 120_000, ready_at_ms: now - 120_000, duration_ms: duration,
  } }, ...extra,
});

test('at equal prices proven hosts precede volume cost, with faults and cache reuse respected',()=>{
 const settings={...options,modelVolumeMonthlyUsd:new Map([[1,20],[2,2.2]])};
 const offers=[offer(1),offer(2)];
 assert.equal(rankVastOffers(offers,histories([success(1)]),settings)[0].machineId,1);
 assert.equal(rankVastOffers(offers,histories([]),settings)[0].machineId,2);
 assert.equal(rankVastOffers([{...offers[0],verified:false},offers[1]],histories([success(1)]),settings)[0].machineId,2,'verified hosts come before proven unverified ones');
 const fault={event:'startup_failure_detected',instance_id:20,occurred_at:iso(now-1000),details:{machine_id:2}};
 assert.equal(rankVastOffers(offers,histories([success(1)],[fault]),settings)[0].machineId,1);
 assert.equal(rankVastOffers(offers,histories([]),{...settings,modelVolumeMachines:new Set([1])})[0].machineId,1);
 assert.equal(rankVastOffers(offers,histories([]),{...settings,modelVolumeMonthlyUsd:new Map([[1,20]])})[0].machineId,1,
  'Unknown storage prices cannot be treated as free');
});

test('at equal prices a completed render on the exact machine outranks untested hosts', () => {
  const h = histories([success(2)]);
  assert.equal(winner([offer(1), offer(2)], h), 2);
  assert.equal(winner([offer(3, { host_id: 42 }), offer(2, { host_id: 42 })], h), 2,
    'A successful machine does not prove every machine belonging to that operator');
});

test('failed, cancelled, future and other-fidelity jobs do not establish success', () => {
  const h = histories([success(1, { status: 'failed' }), success(2, { status: 'cancelled' }),
    success(4, { completed_at: iso(now + 120_000) }),
    success(5, { render_profile: 'enhanced' })]);
  assert.equal(h.size, 0);
});

test('a confirmed startup fault overrides older success until later success, regardless of elapsed time', () => {
  const fault = { event: 'startup_failure_detected', instance_id: 10, occurred_at: iso(now - 30_000),
    details: { machine_id: 1, reason: 'disk_full' } };
  assert.equal(winner([offer(1), offer(2)], histories([success(1)], [fault])), 2);
  assert.equal(winner([offer(1), offer(2)], histories([success(1, { completed_at: iso(now - 10_000) })], [fault])), 1);
  assert.equal(winner([offer(1), offer(2)], histories([success(1)],
    [{ ...fault, occurred_at: iso(now - 25 * 3_600_000) }])), 1);
  const oldSuccess = success(1, { completed_at: iso(now - 365 * 86_400_000) });
  const oldFault = { ...fault, occurred_at: iso(now - 180 * 86_400_000) };
  const h = histories([oldSuccess], [oldFault]);
  assert.equal(h.get(1).startupFailures, 1);
  assert.equal(rankVastOffers([offer(1)], h, options)[0].unresolvedStartupFailure, true);
  assert.equal(winner([offer(1), offer(2)], h), 2);
});

test('all-time successful machines have equal proof priority without seven-day or thirty-day tiers', () => {
  const old = success(1, { completed_at: iso(now - 365 * 86_400_000) });
  const h = histories([old, success(2)]);
  assert.equal(h.get(1).completedRenders, 1);
  assert.equal(winner([offer(1, { dph_total: .2 }), offer(2, { dph_total: .3 })], h), 1);
  assert.deepEqual(rankVastOffers([offer(1), offer(2)], h, options).map(x => x.proven), [1, 1]);
});

test('retained volumes precede render proof without inventing success, while unresolved faults still override them', () => {
  const offers = [offer(1, { verified: true }), offer(2, { verified: true })];
  const settings = { ...options, modelVolumeMachines: new Set([2]), modelVolumeContainerGb: 40 };
  assert.equal(rankVastOffers(offers, histories([success(1), success(2)]), settings)[0].machineId, 2);
  const unproven = rankVastOffers(offers, histories([success(1)]), settings)[0];
  assert.equal(unproven.machineId, 2, 'An eligible retained volume is the top preference');
  assert.equal(unproven.completedRenders, 0, 'Storage is not completed render proof');
  const fault = { event: 'startup_failure_detected', instance_id: 20, occurred_at: iso(now - 1_000), details: { machine_id: 2 } };
  assert.equal(rankVastOffers(offers, histories([success(1), success(2)], [fault]), settings)[0].machineId, 1);
});

test('valid startup samples from old completed videos remain usable', () => {
  const row = timedSuccess(1, 120_000);
  const age = 365 * 86_400_000;
  row.completed_at = iso(now - age);
  row.worker_metadata.vast_startup_timing.started_at_ms -= age;
  row.worker_metadata.vast_startup_timing.ready_at_ms -= age;
  assert.equal(rankVastOffers([offer(1)], histories([row]), options)[0].coldStartMedianMs, 120_000);
});

test('provider throttling, occupancy hints and ordinary removals are not hardware failures', () => {
  const events = [
    { event: 'resume_failed', details: { machine_id: 1, http_status: 429 } },
    { event: 'worker_removed', details: { machine_id: 1, purpose: 'unavailable_gpu' } },
    { event: 'passive_availability', details: { identity: { machineId: 1 }, availability: 'unavailable' } },
  ].map(e => ({ ...e, instance_id: 10, occurred_at: iso(now - 30_000) }));
  const h = histories([success(1)], events);
  assert.equal(h.get(1).startupFailures, 0);
  assert.equal(h.get(1).successfulResumes, 0);
  assert.equal(winner([offer(1), offer(2)], h), 1);
});

test('first starts of successfully rendered machines are compared separately from resumes', () => {
  const slow = timedSuccess(1, 600_000), fast = timedSuccess(2, 120_000);
  slow.worker_metadata.vast_startup_timing = { ...slow.worker_metadata.vast_startup_timing,
    kind: 'resume', source: 'demand_resume', duration_ms: 1_000,
    started_at_ms: now - 121_000, ready_at_ms: now - 120_000 };
  const ranked = rankVastOffers([offer(1), offer(2)], histories([slow, fast]), options);
  assert.equal(ranked[0].machineId, 2, 'A one-second wake is not a one-second fresh model installation');
  assert.equal(ranked[1].coldStartMedianMs, null);
  assert.equal(ranked[1].resumeMedianMs, 1_000);
});

test('faster measured first starts win among equally verified proven machines', () => {
  assert.equal(winner([offer(1), offer(2)],
    histories([timedSuccess(1, 600_000), timedSuccess(2, 120_000)])), 2);
  const legacy = success(1, { worker_metadata: { vast_worker: { machine_id: 1, instance_id: 10 }, cold_boot_ms: 0 } });
  assert.equal(winner([offer(1), offer(2)], histories([legacy, timedSuccess(2, 120_000)])), 2,
    'A legacy zero/waiting_ms is unknown, not instant startup');
});

test('multiple clips on one instance do not turn one startup into many samples', () => {
  const first = timedSuccess(1, 100_000);
  const later = structuredClone(first); later.id = 'next-clip';
  const other = timedSuccess(1, 300_000, { id: 'other-instance' });
  other.worker_metadata.vast_worker.instance_id = 11;
  other.worker_metadata.vast_startup_timing.instance_id = 11;
  const h = histories([first, first, later, other]);
  const r = rankVastOffers([offer(1)], h, options)[0];
  assert.equal(h.get(1).completedRenders, 3);
  assert.equal(r.coldStartSamples, 2);
  assert.equal(r.coldStartMedianMs, 200_000);
});

test('malformed and mismatched startup evidence cannot reward a host', () => {
  const row = timedSuccess(1, 1_000);
  row.worker_metadata.vast_startup_timing.machine_id = 2;
  assert.equal(rankVastOffers([offer(1)], histories([row]), options)[0].coldStartMedianMs, null);
});

test('verification and whole-percentage reliability bands provide neutral-history ordering', () => {
  assert.equal(winner([offer(1, { verified: false }), offer(2)], new Map()), 2);
  assert.equal(winner([offer(1), offer(2, { hosting_type: 1 })], new Map()), 2);
  assert.equal(winner([offer(1, { reliability: .981 }), offer(2, { reliability: .995 })], new Map()), 2);
});

test('model transfer costs count and missing prices are not treated as free', () => {
  const ranked = rankVastOffers([offer(1, { dph_total: .2, inet_down_cost: .01 }),
    offer(2, { dph_total: .3, inet_down_cost: 0 }), offer(3, { dph_total: .1, inet_down_cost: undefined })], new Map(), options);
  assert.deepEqual(ranked.map(row => row.machineId), [3, 1, 2], 'cheapest hourly price wins');
  const byMachine = new Map(ranked.map(row => [row.machineId, row]));
  assert.equal(byMachine.get(1).firstHourUsd, .76);
  assert.equal(byMachine.get(2).storageMonthlyUsd, 16);
  assert.equal(byMachine.get(3).firstHourUsd, null);
});

test('startup measurement rejects old warm-worker ages and mismatched resume targets', () => {
  const worker = { instance_id: 10, machine_id: 1, allocated_at_ms: now - 120_000 };
  assert.equal(vastStartupTiming(worker, iso(now - 180_000), undefined, now).duration_ms, 120_000);
  assert.equal(vastStartupTiming(worker, iso(now - 30_000), undefined, now), null);
  assert.equal(vastStartupTiming(worker, iso(now - 30_000), { instanceId: 11, startedAt: now - 1_000 }, now), null);
  const wake = vastStartupTiming(worker, iso(now - 30_000), { instanceId: 10, startedAt: now - 10_000 }, now);
  assert.equal(wake.kind, 'resume'); assert.equal(wake.duration_ms, 10_000);
});


test('an eligible retained cache takes priority over a fresh host', () => {
  assert.equal(winner([offer(1, { verified: false, datacenter: true }), offer(2)], new Map()), 2,
    'A datacenter flag alone does not establish verified status');
  const offers = [offer(1, { verified: false, dph_total: .1 }), offer(2, { dph_total: .4 })];
  const settings = { ...options, modelVolumeMachines: new Set([1]),
    modelVolumeMonthlyUsd: new Map([[1, 2.2], [2, 20]]) };
  assert.equal(rankVastOffers(offers, histories([success(1)]), settings)[0].machineId, 2,
    'a verified host comes before a cheaper unverified retained cache');
  const fault = { event: 'startup_failure_detected', instance_id: 20,
    occurred_at: iso(now - 1000), details: { machine_id: 2 } };
  assert.equal(rankVastOffers(offers, histories([success(1)], [fault]), settings)[0].machineId, 1,
    'Verification does not override an unresolved startup failure');
});

test('after filtering verified hosts come first, then the cheapest; an unresolved fault goes last', () => {
  const offers = [offer(1, { dph_total: .7 }), offer(2, { verified: false, dph_total: .55 }), offer(3, { dph_total: .6 })];
  const settings = { ...options, modelVolumeMachines: new Set([1]) };
  assert.deepEqual(rankVastOffers(offers, histories([success(1)]), settings).map(row => row.machineId), [3, 1, 2],
    'proof and a retained volume do not outrank a cheaper verified offer; unverified comes after verified');
  assert.equal(winner([offer(4, { verification: 'deverified', verified: false, dph_total: .596 }), offer(5, { dph_total: .609 })], new Map()), 5,
    'the verified UK 4090 beats the slightly cheaper deverified one');
  const fault = { event: 'startup_failure_detected', instance_id: 20, occurred_at: iso(now - 1_000), details: { machine_id: 2 } };
  assert.deepEqual(rankVastOffers(offers, histories([], [fault]), options).map(row => row.machineId), [3, 1, 2]);
});

test('standard cost mode excludes data centers and accepts the cheapest slower host', () => {
  const settings = { ...options, nonDatacenterOnly: true, costFirst: true };
  const ranked = rankVastOffers([
    offer(1, { dph_total: .20, datacenter: true, verified: true }),
    offer(2, { dph_total: .24, hosting_type: 0, verified: false }),
    offer(3, { dph_total: .28, hosting_type: 0, verified: true }),
  ], new Map(), settings);
  assert.deepEqual(ranked.map(row => row.machineId), [2, 3]);
});
