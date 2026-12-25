import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import {
  classifyVastAvailability, providerHourlyPricing, parseVastModelListing,
  safeVastResultUrl, VAST_MODEL_ROOT,
} from '../src/lib/vast-passive-inspection.ts';

const worker = { id: 11, machine_id: 22, num_gpus: 1, gpu_frac: 1,
  actual_status: 'exited', intended_status: 'stopped', cur_state: 'stopped',
  instance: { gpuCostPerHour: 0, diskHour: .015, totalHour: .015 },
  search: { gpuCostPerHour: .267, diskHour: .015, totalHour: .282 } };
const offer = { id: 33, machine_id: 22, gpu_ids: [44], num_gpus: 1, gpu_frac: 1, rentable: true, rented: true };
const known = { instanceId: 11, machineId: 22, gpuIds: [44], offerId: 33, binding: 'captured' };
const expected = [{ path: 'diffusion_models/model.safetensors', bytes: 123 }];
const listing = `${VAST_MODEL_ROOT}:\ntotal 0\ndrwxr-xr-x 2 root root 4096 Oct 24 12:00 diffusion_models\n\n${VAST_MODEL_ROOT}/diffusion_models:\ntotal 1\n-rw-r--r-- 1 root root 123 Oct 24 12:00 model.safetensors\n`;

test('marketplace flags require exact physical identity and ignore caller-relative rented', () => {
  assert.equal(classifyVastAvailability(worker, [offer], undefined, true).availability, 'available');
  assert.equal(classifyVastAvailability(worker, [{ ...offer, rentable: false }], known, true).availability, 'unavailable');
  assert.equal(classifyVastAvailability(worker, [{ ...offer, rented: false }], known, true).availability, 'available');
  for (const [rows, identity, complete] of [
    [[offer], known, false], [[], known, true], [[{ ...offer, rentable: null }], known, true],
    [[offer, { ...offer, id: 34, rentable: false }], known, true],
    [[offer, { ...offer, id: 34, gpu_ids: [45] }], undefined, true],
    [[{ ...offer, gpu_ids: [44, 44] }], undefined, true],
    [[{ ...offer, machine_id: 23 }], undefined, true],
    [[offer, { ...offer, id: 34, gpu_ids: [45] }], { ...known, instanceId: 12 }, true],
  ]) assert.equal(classifyVastAvailability(worker, rows, identity, complete).availability, 'unknown');
  assert.equal(classifyVastAvailability({ ...worker, gpu_ids: [44] }, [offer], undefined, true).identity.binding, 'instance_gpu_ids');
});

const sharedWorker = { ...worker, gpu_frac: .5 };
const ownedOffer = { ...offer, gpu_frac: .5 };
const otherOffer = { ...ownedOffer, id: 34, gpu_ids: [45], rented: false, rentable: false };
const wholeHostOffer = { ...offer, id: 35, gpu_ids: [44, 45], num_gpus: 2, rentable: false };
const ownedSnapshot = { instances: [sharedWorker], complete: true, scope: 'same_account' };

test('one owned contract and a unique own-overlap offer identify the exact GPU on a multi-GPU host', () => {
  const rows = [wholeHostOffer, ownedOffer, otherOffer];
  assert.equal(classifyVastAvailability(sharedWorker, rows, undefined, true).availability, 'unknown');
  const result = classifyVastAvailability(sharedWorker, rows, undefined, true, ownedSnapshot);
  assert.equal(result.availability, 'available');
  assert.equal(result.identity.binding, 'own_rental_overlap');
  assert.deepEqual(result.identity.gpuIds, [44]);
  assert.equal(classifyVastAvailability(sharedWorker, [wholeHostOffer, { ...ownedOffer, rentable: false }],
    undefined, true, ownedSnapshot).availability, 'unavailable');
  // Other owned rentals on a different machine do not change this binding.
  assert.equal(classifyVastAvailability(sharedWorker, rows, undefined, true,
    { ...ownedSnapshot, instances: [sharedWorker, { ...worker, id: 99, machine_id: 98 }] }).availability, 'available');
});

test('own-overlap identity never treats another caller or an ambiguous ownership list as proof', () => {
  for (const snapshot of [undefined, { ...ownedSnapshot, complete: false }, { ...ownedSnapshot, scope: 'another_account' },
    { ...ownedSnapshot, instances: [] }, { ...ownedSnapshot, instances: [{ ...sharedWorker, id: 12 }] },
    { ...ownedSnapshot, instances: [sharedWorker, { ...sharedWorker, id: 12, label: 'unrelated-manual-rental' }] },
    { ...ownedSnapshot, instances: [sharedWorker, sharedWorker] },
    { ...ownedSnapshot, instances: [sharedWorker, { id: 90 }] }]) {
    assert.equal(classifyVastAvailability(sharedWorker, [wholeHostOffer, ownedOffer, otherOffer], undefined, true,
      snapshot).availability, 'unknown');
  }
  for (const rows of [[wholeHostOffer], [wholeHostOffer, { ...ownedOffer, rented: false }],
    [wholeHostOffer, { ...ownedOffer, rented: undefined }],
    [wholeHostOffer, ownedOffer, { ...otherOffer, rented: true }],
    [wholeHostOffer, { ...ownedOffer, gpu_frac: 1 }],
    [ownedOffer, { ...wholeHostOffer, gpu_ids: [45, 46] }]]) {
    assert.equal(classifyVastAvailability(sharedWorker, rows, undefined, true, ownedSnapshot).availability, 'unknown');
  }
  assert.equal(classifyVastAvailability(sharedWorker, [ownedOffer], undefined, false, ownedSnapshot).availability, 'unknown');
});

test('cached own-overlap provenance must be revalidated and cannot survive changed ownership', () => {
  const captured = { ...known, binding: 'own_rental_overlap', accountScope: 'same_account' };
  assert.equal(classifyVastAvailability(sharedWorker, [ownedOffer], captured, true).availability, 'unknown');
  assert.equal(classifyVastAvailability(sharedWorker, [ownedOffer], captured, true, ownedSnapshot).availability, 'available');
  assert.equal(classifyVastAvailability(sharedWorker, [ownedOffer], captured, true,
    { ...ownedSnapshot, instances: [sharedWorker, { ...sharedWorker, id: 12 }] }).availability, 'unknown');
});

test('provider prices retain the stopped current rate separately from the running quote', () => {
  assert.deepEqual(providerHourlyPricing(worker.instance), { gpuHourlyUsd: 0, storageHourlyUsd: .015, totalHourlyUsd: .015 });
  assert.equal(providerHourlyPricing(worker.search).totalHourlyUsd, .282);
  assert.equal(providerHourlyPricing({ gpuCostPerHour: null, diskHour: .015, totalHour: .015 }), null);
  assert.equal(providerHourlyPricing({ gpuCostPerHour: 0, diskHour: -.015, totalHour: .015 }), null);
});

test('cached inventory requires a complete recursive listing, regular files and expected byte sizes', () => {
  assert.equal(parseVastModelListing(listing, expected).status, 'complete');
  assert.equal(parseVastModelListing(listing.replace(' 123 ', ' 0 '), expected).status, 'missing');
  assert.deepEqual(parseVastModelListing(listing, [{ ...expected[0], bytes: 124 }]).mismatched, [expected[0].path]);
  assert.equal(parseVastModelListing(listing.replace('-rw-r--r--', 'lrwxrwxrwx'), expected).status, 'missing');
  assert.equal(parseVastModelListing(`${listing}ls: cannot open directory: Permission denied`, expected).status, 'unknown');
  assert.equal(parseVastModelListing('unrecognized response', expected).status, 'unknown');
  assert.equal(parseVastModelListing(listing, [{ path: '../private.safetensors' }]).status, 'unknown');
  const overlay = '/var/lib/docker/overlay2/abcdef012345/diff';
  const hostListing = listing.replaceAll(VAST_MODEL_ROOT, `${overlay}${VAST_MODEL_ROOT}`).replaceAll('Oct 24 12:00', '10月 24 13:42');
  assert.equal(parseVastModelListing(hostListing, expected).status, 'unknown');
  assert.equal(parseVastModelListing(hostListing, expected, undefined, overlay).status, 'complete');
});

test('signed output URLs stay on the provider bucket and cannot redirect to an arbitrary host', () => {
  assert.ok(safeVastResultUrl('https://s3.amazonaws.com/vast.ai/instance_logs/test.log?signature=abc'));
  assert.ok(safeVastResultUrl('https://s3.amazonaws.com/public.vast.ai/instance_logs/test.log'));
  assert.ok(safeVastResultUrl('https://vast.ai.s3.us-west-2.amazonaws.com/instance_logs/test.log?signature=abc'));
  for (const url of ['http://s3.amazonaws.com/vast.ai/instance_logs/a',
    'https://s3.amazonaws.com.evil.test/vast.ai/instance_logs/a',
    'https://s3.amazonaws.com/another-bucket/instance_logs/a',
    'https://user:pass@s3.amazonaws.com/vast.ai/instance_logs/a',
    'https://127.0.0.1/instance_logs/a', 'https://s3.amazonaws.com:8443/vast.ai/instance_logs/a'])
    assert.equal(safeVastResultUrl(url), null);
});

// Import the server helper with its framework-only marker removed, preserving
// the real implementation and replacing network calls through its test seam.
let source = readFileSync(new URL('../src/lib/server/vast-standby-inspection.ts', import.meta.url), 'utf8');
source = source.replace('import "server-only";', '').replaceAll('"../vast-passive-inspection.ts"',
  JSON.stringify(new URL('../src/lib/vast-passive-inspection.ts', import.meta.url).href));
const api = await import('data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(source, { mode: 'transform' })).toString('base64'));
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

test('passive inspection reads saved pricing and searches all availability flags without starting a worker', async () => {
  const calls = [];
  const result = await api.inspectVastStandby(worker, undefined, { apiKey: 'test', fetcher: async (url, init) => {
    calls.push([url, init]);
    if (url.includes('/api/v1/instances/')) return json({ success: true, instances: [worker], instances_found: 1, total_instances: 1, next_token: null });
    return url.includes('/bundles/') ? json({ offers: [offer] }) : json({ instances: worker });
  } });
  assert.equal(result.availability, 'available');
  assert.equal(result.currentPricing.gpuHourlyUsd, 0);
  assert.equal(result.runningPricing.gpuHourlyUsd, .267);
  assert.equal(result.providerStatus, 'exited');
  const market = calls.find(([url]) => url.includes('/bundles/'));
  assert.deepEqual(JSON.parse(market[1].body).rentable, { in: [true, false] });
  assert.ok(calls.every(([url]) => !url.includes('/command/')));
});

test('multi-GPU passive inspection binds through complete same-account rentals without waking or buying capacity', async () => {
  const calls = [];
  const runtime = { apiKey: 'test', fetcher: async (url, init) => {
    calls.push([url, init]);
    if (url.includes('/api/v1/instances/')) return json({ success: true, instances: [sharedWorker], instances_found: 1, next_token: null, total_instances: 1 });
    if (url.includes('/bundles/')) return json({ offers: [wholeHostOffer, ownedOffer, otherOffer], truncated: false });
    return json({ instances: sharedWorker });
  } };
  const first = await api.inspectVastStandby(sharedWorker, undefined, runtime);
  assert.equal(first.availability, 'available');
  assert.equal(first.identity.binding, 'own_rental_overlap');
  assert.deepEqual(first.identity.gpuIds, [44]);
  const censusBefore = calls.filter(([url]) => url.includes('/api/v1/instances/')).length;
  assert.ok(censusBefore > 0);
  const second = await api.inspectVastStandby(sharedWorker, first.identity, runtime);
  assert.equal(second.availability, 'available');
  assert.ok(calls.filter(([url]) => url.includes('/api/v1/instances/')).length > censusBefore,
    'An inferred binding must be revalidated on subsequent checks');
  assert.ok(calls.every(([, init]) => init.headers.Authorization === 'Bearer test'));
  assert.ok(calls.every(([url, init]) => init.method === 'GET' || (init.method === 'POST' && url.includes('/bundles/'))));
});

test('separate availability partitions recover an owned GPU omitted by the broad marketplace response', async () => {
  const partitions = [];
  const result = await api.inspectVastStandby(sharedWorker, undefined, { apiKey: 'test', fetcher: async (url, init) => {
    if (url.includes('/api/v1/instances/')) return json({ instances: [sharedWorker], instances_found: 1, total_instances: 1, next_token: null });
    if (url.includes('/bundles/')) {
      const query = JSON.parse(init.body); partitions.push(query.rentable.eq);
      assert.equal(query.num_gpus.eq, 1);
      assert.equal(query.rented.eq, true);
      return json({ offers: query.rentable.eq === true ? [ownedOffer] : [otherOffer], truncated: false });
    }
    return json({ instances: sharedWorker });
  } });
  assert.deepEqual(partitions.sort(), [false, true]);
  assert.equal(result.availability, 'available');
  assert.deepEqual(result.identity.gpuIds, [44]);
});

test('incomplete or changing ownership census never produces an available result', async () => {
  for (const mode of ['duplicate_page', 'changing_ownership', 'other_contract']) {
    let reads = 0;
    const result = await api.inspectVastStandby(sharedWorker, undefined, { apiKey: 'test', fetcher: async url => {
      if (url.includes('/bundles/')) return json({ offers: [wholeHostOffer, ownedOffer, otherOffer], truncated: false });
      if (url.includes('/api/v1/instances/')) {
        reads++;
        if (mode === 'duplicate_page') return json({ instances: [sharedWorker], instances_found: 1, total_instances: 2, next_token: 'repeated-token' });
        if (mode === 'changing_ownership' && reads > 1) return json({ instances: [], instances_found: 0, next_token: null, total_instances: 0 });
        const instances = mode === 'other_contract' ? [sharedWorker, { ...sharedWorker, id: 12 }] : [sharedWorker];
        return json({ instances, instances_found: instances.length, total_instances: instances.length, next_token: null });
      }
      return json({ instances: sharedWorker });
    } });
    assert.equal(result.availability, 'unknown', mode);
  }
});

test('stopped inventory uses only a canned ls and retries delayed signed output without credentials', async () => {
  const calls = [], pauses = [];
  let logAttempts = 0;
  const result = await api.inspectVastCachedModels(worker, expected, { apiKey: 'test', pause: async ms => pauses.push(ms),
    fetcher: async (url, init) => {
      calls.push([url, init]);
      if (url.includes('/command/')) return json({ success: true, result_url: 'https://s3.amazonaws.com/vast.ai/instance_logs/test.log?signature=abc' });
      if (url.startsWith('https://s3.')) return ++logAttempts === 1 ? new Response('', { status: 403 }) : new Response(listing);
      return json({ instances: worker });
    } });
  assert.equal(result.status, 'complete');
  const command = calls.find(([url]) => url.includes('/command/'));
  assert.equal(command[1].method, 'PUT');
  assert.equal(JSON.parse(command[1].body).command, `ls -lR ${VAST_MODEL_ROOT}`);
  const outputCalls = calls.filter(([url]) => url.startsWith('https://s3.'));
  assert.equal(outputCalls.length, 2);
  assert.ok(outputCalls.every(([, init]) => init.headers === undefined && init.redirect === 'error'));
  assert.deepEqual(pauses, [1000]);
});

test('inventory refuses running workers and untrusted result URLs; it does not wake or repair them', async () => {
  let calls = 0;
  const runtime = { apiKey: 'test', fetcher: async (url) => {
    calls++;
    return url.includes('/command/') ? json({ result_url: 'https://evil.test/private' }) : json({ instances: worker });
  } };
  assert.equal((await api.inspectVastCachedModels({ ...worker, actual_status: 'running' }, expected, runtime)).status, 'not_stopped');
  assert.equal(calls, 0);
  assert.equal((await api.inspectVastCachedModels(worker, expected, runtime)).reason, 'listing_result_url_rejected');
  assert.equal(calls, 2);
});

const since = Date.parse('2026-10-24T00:00:00Z') / 1000;
const charge = id => ({ type: 'instance', source: `instance-${id}`, start: since, end: since + 3600, amount: .066,
  items: [{ type: 'gpu', amount: .048 }, { type: 'disk', amount: .017 }, { type: 'bwd', amount: .001 }, { type: 'bwu', amount: 0 }] });
test('actual charges follow bounded pagination and group rounded provider billing by instance and UTC day', async () => {
  const urls = [];
  const result = await api.reconcileVastCharges({ since, until: since + 86399, instanceIds: [11] }, { apiKey: 'test',
    fetcher: async url => { urls.push(url); return urls.length === 1
      ? json({ results: [charge(12)], next_token: 'second-page' })
      : json({ results: [charge(11)], next_token: false }); } });
  assert.equal(result.complete, true);
  assert.equal(result.pages, 2);
  assert.equal(new URL(urls[1]).searchParams.get('after_token'), 'second-page');
  assert.deepEqual(JSON.parse(new URL(urls[1]).searchParams.get('select_filters')), { day: { gte: since, lte: since + 86399 } });
  assert.deepEqual(result.charges, [{ instanceId: 11, day: '2026-10-24', totalUsd: .066, gpuUsd: .048, storageUsd: .017, networkUsd: .001 }]);
});

test('partial billing pages, malformed rows and multi-day grouping remain explicitly incomplete', async () => {
  const runtime = { apiKey: 'test', fetcher: async () => json({ results: [charge(11)], next_token: 'more' }) };
  const partial = await api.reconcileVastCharges({ since, until: since + 3600, maxPages: 1 }, runtime);
  assert.equal(partial.complete, false);
  assert.equal(partial.reason, 'billing_page_limit_reached');
  assert.equal(partial.totals.totalUsd, .066);
  assert.equal((await api.reconcileVastCharges({ since, until: since + 86400 }, runtime)).reason, 'billing_range_must_be_one_utc_day');
  assert.equal((await api.reconcileVastCharges({ since, until: since + 3600 }, { apiKey: 'test',
    fetcher: async () => json({ results: [{ ...charge(11), items: null }], next_token: null }) })).complete, false);
});

test('confirmed disappearance excludes empty lists, auth errors and malformed successful bodies', async () => {
  for (const body of [{ instances: [] }, {}, { success: false, instances: null }, { error: 'auth_error' },
    { instances: null, error: 'auth_error' }, { instances: null, message: 'Provider unavailable' },
    { instances: null, msg: 'Invalid user key' }, { instances: null, detail: 'Proxy error' },
    { instances: null, error: null }, { instances: null, success: 'true' },
    { instances: null, instance: { id: 11 } }])
    assert.equal(await api.confirmVastStandbyMissing(11, { apiKey: 'test', fetcher: async () => json(body) }), false);
  // Observed from GET /api/v0/instances/57464837/: no success property.
  assert.equal(await api.confirmVastStandbyMissing(11, { apiKey: 'test', fetcher: async () => json({ instances: null }) }), true);
  assert.equal(await api.confirmVastStandbyMissing(11, { apiKey: 'test', fetcher: async () => json({ success: true, instances: null }) }), true);
  assert.equal(await api.confirmVastStandbyMissing(11, { apiKey: 'test', fetcher: async () => json({ instances: null }, 503) }), false);
  for (const body of [{}, { error: 'auth_error' }, { error: 'not_found', msg: 'Unknown user key' }])
    assert.equal(await api.confirmVastStandbyMissing(11, { apiKey: 'test', fetcher: async () => json(body, 404) }), false);
  assert.equal(await api.confirmVastStandbyMissing(11, { apiKey: 'test', fetcher: async () => json({ error: 'instance_not_found' }, 404) }), true);
});
