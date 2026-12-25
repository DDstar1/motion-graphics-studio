import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:https';
import { readFileSync } from 'node:fs';
import { maintainVastStandby } from '../src/lib/server/vast-standby.ts';
import { MODEL_INVENTORY_VERSION, VAST_MODEL_ROOT, expectedVastModels } from '../src/lib/vast-passive-inspection.ts';

const worker = { id: 123, machine_id: 456, gpu_ids: [789], num_gpus: 1, gpu_frac: 1,
  label: 'clipweave-minimax-h3:38350:48221', actual_status: 'exited', intended_status: 'stopped',
  cur_state: 'stopped', image_uuid: 'fixture-image', disk_space: 80, dph_total: 0.4 };
const price = { gpuCostPerHour: 0, diskHour: 0.015, totalHour: 0.015 };
const offer = { id: 900, machine_id: 456, gpu_ids: [789], num_gpus: 1, gpu_frac: 1, rentable: true, rented: true };

function fixture(overrides = {}) {
  const now = Date.now();
  return { state: { standbyBillingAt: now }, workers: [], events: [], writes: [], trace: [], busy: false,
    lease: null, offers: [offer], detail: worker, missingStatus: 200, inventoryCommands: 0, ...overrides };
}
function preparedState(extra = {}) {
  return { standbyBillingAt: Date.now(), standbyWorkers: { 123: { firstSeen: Date.now() - 4 * 3600000,
    failures: 0, readyAt: Date.now() - 3600000, inventoryAt: Date.now(), inventoryState: 'present',
    inventoryVersion: `${MODEL_INVENTORY_VERSION}:fixture-image`, ...extra } } };
}
function listing() {
  const directories = new Map();
  for (const expected of expectedVastModels()) {
    const index = expected.path.lastIndexOf('/'), directory = expected.path.slice(0, index);
    const files = directories.get(directory) ?? [];
    files.push(`-rw-r--r-- 1 root root ${expected.bytes ?? 123} Oct 24 05:00 ${expected.path.slice(index + 1)}`);
    directories.set(directory, files);
  }
  return [`${VAST_MODEL_ROOT}:`, 'total 0', ...[...directories].flatMap(([directory, files]) =>
    [`${VAST_MODEL_ROOT}/${directory}:`, ...files])].join('\n');
}
async function withFixture(value, run) {
  const previousEnv = { ...process.env }, original = globalThis.fetch;
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: 'https://standby-test.supabase.co',
    SUPABASE_SERVICE_KEY: 'test-only', SUPABASE_SERVICE_ROLE_KEY: 'test-only', VASTAI_API_KEY: 'test-only',
    VAST_STANDBY_MODE: 'enabled', VAST_STANDBY_ENABLED: 'true', CLIPWEAVE_WORKER_AUTH: 'true', CLIPWEAVE_WORKER_SECRET: 'test-only',
    CLIPWEAVE_WORKER_TLS_CERT: 'test-only', VAST_INT8_ENDPOINT_ID: '38350', VAST_INT8_ENDPOINT_NAME: 'clipweave-minimax-h3' });
  globalThis.fetch = async (url, options = {}) => {
    const target = new URL(url), method = options.method ?? 'GET';
    const body = options.body ? JSON.parse(options.body) : {};
    if (target.hostname === 'standby-test.supabase.co') {
      if (target.pathname.endsWith('/comfyTR_vast_worker_events')) {
        value.events.push(body); value.trace.push(`event:${body.event}`); value.onEvent?.(value, body); return Response.json({});
      }
      if (target.pathname.endsWith('/comfyTR_render_jobs')) {
        if (target.searchParams.has('worker_metadata->vast_worker->>instance_id')) return Response.json(value.lastRenderedAt ? [{ completed_at: value.lastRenderedAt, updated_at: value.lastRenderedAt }] : []);
        if (target.searchParams.get('updated_at')?.startsWith('gt.')) {
          value.recentRenderQueries = (value.recentRenderQueries ?? 0) + 1;
          return Response.json(value.interveningRender ? [{ id: 'completed-between-checks' }] : []);
        }
        return Response.json(value.busy ? [{ id: 'active-job' }] : []);
      }
      if (target.pathname.endsWith('/comfyTR_vast_startup_watchdog')) {
        if (method === 'POST') return Response.json({});
        if (method === 'GET') {
          const lease = value.lease ? { ...value.lease, state: structuredClone(value.state) } : null;
          if (lease && value.expiredLease) lease.lease_until = new Date(0).toISOString();
          return Response.json(lease);
        }
        if (body.lease_token) {
          value.lease = { lease_token: body.lease_token, lease_until: body.lease_until };
          return Response.json({ state: structuredClone(value.state) });
        }
        if (body.state) {
          assert.equal(target.searchParams.get('lease_token'), `eq.${value.lease.lease_token}`);
          value.state = structuredClone(body.state); value.trace.push('state_saved');
          value.stateSaves ??= []; value.stateSaves.push(structuredClone(body.state));
          value.onStateSave?.(value);
          return Response.json({ profile: 'standard' });
        }
        if (body.lease_token === null) value.lease = null;
        return Response.json({});
      }
    }
    if (target.hostname.endsWith('amazonaws.com')) {
      assert.equal(options.headers?.Authorization, undefined, 'Signed result reads must not receive the Vast key');
      return new Response(value.inventoryComplete === false ? `${VAST_MODEL_ROOT}:\ntotal 0` : listing());
    }
    if (['/api/v0/instances/', '/api/v1/instances/'].includes(target.pathname)) {
      value.instanceListReads = (value.instanceListReads ?? 0) + 1;
      if (value.instanceListStatus && value.instanceListStatus !== 200) return Response.json({
        error: 'provider-error-body-secret-do-not-log', query: 'api_key=query-secret-do-not-log',
      }, { status: value.instanceListStatus, headers: { 'Retry-After': '2' } });
      return Response.json({ instances: value.workers });
    }
    if (/^\/api\/v0\/instances\/command\/\d+\/$/.test(target.pathname)) {
      value.inventoryCommands++;
      assert.deepEqual(body, { command: `ls -lR ${VAST_MODEL_ROOT}` });
      return Response.json({ success: true, result_url: 'https://s3.amazonaws.com/vast.ai/instance_logs/test-listing.txt' });
    }
    const instancePath = /^\/api\/v0\/instances\/(\d+)\/$/.exec(target.pathname);
    if (instancePath) {
      const id = Number(instancePath[1]);
      if (method !== 'GET') {
        value.writes.push({ method, path: target.pathname, body }); value.trace.push(`provider:${method}:${id}`); value.trace.push('provider_write');
        if (method === 'DELETE' && value.deleteMakesGone) {
          value.workers = value.workers.filter(row => row.id !== id);
          value.goneIds ??= new Set(); value.goneIds.add(id);
        }
        value.onProviderWrite?.(value, { method, path: target.pathname, body });
        return Response.json({ success: true });
      }
      const missingStatus = value.goneIds?.has(id) ? 404 : value.missingStatuses?.[id] ?? value.missingStatus;
      if (missingStatus !== 200) return Response.json({ error: value.missingError ?? 'instance_not_found' }, { status: missingStatus });
      const details = value.details?.[id] ?? (value.detail?.id === id ? value.detail : value.workers.find(row => row.id === id));
      return Response.json({ instances: details == null ? null : { ...details, instance: price, search: { ...price, gpuCostPerHour: 0.4, totalHour: 0.415 } } });
    }
    if (target.pathname === '/api/v0/bundles/') {
      const offers = method === 'GET' && value.recruitmentOffers ? value.recruitmentOffers : value.offers;
      return Response.json({ offers, truncated: false });
    }
    if (target.pathname === '/api/v0/autojobs/') return Response.json({ results: value.groups ?? [] });
    if (/^\/api\/v0\/autojobs\/\d+\/$/.test(target.pathname)) {
      value.writes.push({ method, path: target.pathname, body }); value.trace.push('host_filter_write');
      value.onProviderWrite?.(value, { method, path: target.pathname, body });
      return Response.json({ success: true });
    }
    if (target.pathname.startsWith('/api/v0/endptjobs/')) {
      if (method === 'PUT') {
        value.writes.push({ method, path: target.pathname, body }); value.trace.push('provider_write'); value.trace.push('capacity_write');
        value.onProviderWrite?.(value, { method, path: target.pathname, body });
        if (value.failRecruitment && value.state.standbyReplacementPending?.phase !== 'remove') return Response.json({ error: 'temporary_provider_failure' }, { status: 503 });
        assert.ok(value.state.standbyPreparationStartedAt || value.state.demandPreparationStartedAt ||
          value.state.standbyReplacementPending?.requestedAt, 'Preparation deadline or charged replacement intent must be durable before capacity changes');
        return Response.json({ success: true });
      }
      return Response.json({ result: { api_key: 'test-only', endpoint_state: 'active', max_workers: 1,
        cold_workers: 1, min_load: 0, inactivity_timeout: 5400 } });
    }
    throw new Error(`Unexpected mocked request ${method} ${target.pathname}`);
  };
  try { await run(value); }
  finally {
    globalThis.fetch = original;
    for (const key of Object.keys(process.env)) if (!(key in previousEnv)) delete process.env[key];
    Object.assign(process.env, previousEnv);
  }
}

test('existing sleeping standby stays passive for available or unknown exact GPU observations', async () => {
  for (const [availability, offers] of [['available', [offer]], ['unknown', []]]) {
    const value = fixture({ workers: [worker], state: preparedState({ failures: 0, resumedAt: Date.now() - 3600000 }), offers });
    await withFixture(value, async current => {
      const result = await maintainVastStandby();
      assert.equal(result.workers[0].availability, availability);
      assert.deepEqual(current.writes, [], 'Passive checks cannot resume/delete workers or rewrite endpoint floors');
      assert.equal(current.inventoryCommands, 0, 'Fresh cached inventory is reused');
      assert.ok(current.state.standbyWorkers[123], 'Marketplace adversity preserves cached storage');
      assert.ok(current.events.some(event => event.event === 'passive_availability' && event.details.availability === availability));
      assert.equal(current.events.find(event => event.event === 'worker_price').details.storage_hourly_usd, 0.015);
      assert.equal((await maintainVastStandby()).status, 'recent');
      assert.ok(current.events.some(event => event.event === 'check_skipped' && event.details.reason === 'recent'));
      assert.deepEqual(current.writes, []);
    });
  }
});

test('a queued render protects the worker while passive observations continue', async () => {
  await withFixture(fixture({ workers: [worker], state: preparedState(), busy: true }), async current => {
    await maintainVastStandby();
    assert.deepEqual(current.writes, []);
    assert.ok(current.events.some(event => event.event === 'passive_availability'));
    assert.equal(current.events.find(event => event.event === 'worker_sample').details.standby, false);
  });
});

test('stale model inventory uses only the stopped-file listing API and never wakes the worker', async () => {
  await withFixture(fixture({ workers: [worker], state: preparedState({ inventoryAt: 0 }) }), async current => {
    await maintainVastStandby();
    assert.equal(current.inventoryCommands, 1);
    const inventory = current.events.find(event => event.event === 'model_inventory');
    assert.equal(inventory.details.state, 'present');
    assert.equal(inventory.details.expected_files, 7);
    assert.deepEqual(current.writes, []);
  });
});

test('initial recruitment persists its bounded deadline before capacity writes and never sets an active floor', async () => {
  await withFixture(fixture(), async current => {
    assert.equal((await maintainVastStandby()).status, 'recruiting');
    assert.ok(current.state.standbyRecruitingAt);
    assert.ok(current.state.standbyPreparationStartedAt);
    assert.ok(current.trace.indexOf('state_saved') < current.trace.indexOf('provider_write'));
    assert.ok(current.writes.length > 0);
    for (const write of current.writes) assert.equal(write.body.min_load, 0);
    assert.equal(current.writes.at(-1).body.inactivity_timeout, 5400);
    assert.ok(current.events.some(event => event.event === 'recruitment_started'));
    assert.equal((await maintainVastStandby()).status, 'recent');
  });
});

test('expired preparation and startup cooldown cannot recruit another billable worker', async () => {
  for (const [state, expected] of [
    [{ standbyPreparationStartedAt: Date.now() - 91 * 60000 }, 'preparation_timeout'],
    [{ exhaustedUntil: Date.now() + 60000 }, 'cooldown'],
  ]) await withFixture(fixture({ state: { ...state, standbyBillingAt: Date.now() } }), async current => {
    assert.equal((await maintainVastStandby()).status, expected);
    assert.deepEqual(current.writes, []);
    assert.ok(current.events.some(event => event.event === 'check_skipped' && event.details.reason === expected));
  });
});

test('a worker missing from the list is preserved until its individual contract is confirmed gone', async () => {
  for (const missing of [{}, { missingStatus: 404, missingError: 'not_found' }]) await withFixture(fixture({ state: preparedState(), ...missing }), async current => {
    assert.equal((await maintainVastStandby()).status, 'unknown');
    assert.ok(current.state.standbyWorkers[123]);
    assert.deepEqual(current.writes, []);
    assert.ok(current.events.some(event => event.event === 'worker_missing' && event.details.reason === 'listing_missing_unconfirmed'));
  });
  await withFixture(fixture({ state: preparedState(), missingStatus: 404 }), async current => {
    assert.equal((await maintainVastStandby()).status, 'recruiting');
    assert.equal(current.state.standbyWorkers[123], undefined);
    assert.ok(current.writes.length > 0);
    assert.ok(current.events.some(event => event.event === 'worker_missing' && event.details.reason === 'confirmed_gone'));
  });
});


test('expired preparation releases only the active floor even when an unrelated render is queued', async () => {
  const started = Date.now() - 91 * 60000;
  const state = { ...preparedState({ preparing: true, preparationStartedAt: started }),
    standbyPreparationStartedAt: started, standbyRecruitingAt: started };
  await withFixture(fixture({ workers: [worker], state, busy: true }), async current => {
    await maintainVastStandby();
    assert.equal(current.writes.length, 1);
    assert.match(current.writes[0].path, /endptjobs/);
    assert.equal(current.writes[0].body.min_load, 0);
    assert.equal(current.state.standbyWorkers[123].preparing, false);
    assert.ok(current.events.some(event => event.event === 'preparation_timeout' && event.details.limit_minutes === 90));
  });
});

test('incomplete initial preparation retries at most three resumes without extending its original deadline', async () => {
  const started = Date.now() - 10 * 60000;
  const state = { ...preparedState({ preparing: true, preparationStartedAt: started, inventoryState: 'missing' }),
    standbyPreparationStartedAt: started, standbyRecruitingAt: started };
  await withFixture(fixture({ workers: [worker], state, inventoryComplete: false }), async current => {
    for (let attempt = 1; attempt <= 4; attempt++) {
      await maintainVastStandby();
      assert.equal(current.writes.filter(write => write.path === '/api/v0/instances/123/').length, Math.min(attempt, 3));
      assert.equal(current.state.standbyWorkers[123].preparationResumes, Math.min(attempt, 3));
      assert.equal(current.state.standbyWorkers[123].preparationStartedAt, started);
      assert.equal(current.state.standbyPreparationStartedAt, started);
      current.state.standbyCheckedAt = Date.now() - 11 * 60000;
    }
    for (const write of current.writes) {
      if (write.path === '/api/v0/instances/123/') assert.deepEqual(write.body, { state: 'running' });
      else { assert.equal(write.body.min_load, 0); assert.equal(write.body.inactivity_timeout, 5400); }
    }
    const requests = current.events.filter(event => event.event === 'resume_requested');
    assert.deepEqual(requests.map(event => event.details.attempt), [1, 2, 3]);
    assert.ok(requests.every(event => event.details.purpose === 'initial_preparation'));
    assert.ok(current.trace.indexOf('state_saved') < current.trace.indexOf('provider_write'));
  });
});

test('a render arriving after recruitment intent is saved vetoes the provider capacity write', async () => {
  await withFixture(fixture({ onStateSave: current => { current.busy = true; } }), async current => {
    await maintainVastStandby();
    assert.ok(current.state.standbyPreparationStartedAt);
    assert.deepEqual(current.writes, []);
  });
});


test('expired empty preparation retries in a fresh window after cooldown and stops at three UTC-day windows', async () => {
  const started = Date.now() - 91 * 60000;
  const state = { standbyBillingAt: Date.now(), standbyPreparationStartedAt: started,
    standbyRecruitingAt: started, standbyRecruitmentDay: new Date().toISOString().slice(0, 10), standbyRecruitmentsToday: 1 };
  await withFixture(fixture({ state }), async current => {
    assert.equal((await maintainVastStandby()).status, 'preparation_timeout');
    assert.ok(current.state.standbyRetryAfter > Date.now());
    assert.equal(current.state.standbyPreparationStartedAt, started);
    assert.deepEqual(current.writes, []);
    for (const expectedCount of [2, 3]) {
      const beforeRetry = Date.now();
      current.state.standbyRetryAfter = beforeRetry - 1;
      current.state.standbyCheckedAt = 0;
      assert.equal((await maintainVastStandby()).status, 'recruiting');
      assert.equal(current.state.standbyRecruitmentsToday, expectedCount);
      assert.ok(current.state.standbyPreparationStartedAt >= beforeRetry, 'A retry gets a new bounded window');
      assert.notEqual(current.state.standbyPreparationStartedAt, started);
      assert.equal(current.state.standbyRetryAfter, undefined);
      current.state.standbyPreparationStartedAt = Date.now() - 91 * 60000;
    }
    const writesAtCap = current.writes.length;
    current.state.standbyRetryAfter = Date.now() - 1;
    current.state.standbyCheckedAt = 0;
    assert.equal((await maintainVastStandby()).status, 'preparation_timeout');
    assert.equal(current.state.standbyRecruitmentsToday, 3);
    assert.equal(current.writes.length, writesAtCap, 'An expired third window cannot recruit a fourth worker');
    delete current.state.standbyRecruitingAt;
    delete current.state.standbyPreparationStartedAt;
    current.state.standbyCheckedAt = 0;
    assert.equal((await maintainVastStandby()).status, 'recruitment_budget_exhausted');
    assert.equal(current.writes.length, writesAtCap, 'Clearing stale deadline fields cannot bypass the daily budget');
  });
});

test('a render that started and finished between idle observations is excluded from standby spend', async () => {
  for (const interveningRender of [false, true]) {
    const sample = { at: Date.now() - 10 * 60000, status: 'exited', standby: true, hourly: 0.015 };
    await withFixture(fixture({ workers: [worker], state: preparedState({ sample }), interveningRender }), async current => {
      await maintainVastStandby();
      assert.equal(current.recentRenderQueries, 1);
      const recorded = current.events.find(event => event.event === 'worker_sample');
      assert.equal(recorded.details.intervening_render, interveningRender);
      assert.equal(recorded.details.standby, !interveningRender);
      if (interveningRender) {
        assert.equal(recorded.estimated_cost_usd, null);
        assert.equal(recorded.observed_seconds, 0);
      } else assert.ok(recorded.estimated_cost_usd > 0, 'The quiet control interval remains attributable to standby');
      assert.deepEqual(current.writes, []);
    });
  }
});

test('provider status changes between list and detail observations leave the cost interval unpriced', async () => {
  const sample = { at: Date.now() - 10 * 60000, status: 'exited', standby: true, hourly: 0.015 };
  await withFixture(fixture({ workers: [worker], detail: { ...worker, actual_status: 'running' },
    state: preparedState({ sample }) }), async current => {
    await maintainVastStandby();
    const recorded = current.events.find(event => event.event === 'worker_sample');
    assert.equal(recorded.details.status, 'transitioning');
    assert.equal(recorded.details.hourly_usd, null);
    assert.equal(recorded.estimated_cost_usd, null);
    assert.equal(recorded.observed_seconds, 0);
    assert.ok(recorded.unpriced_seconds >= 600);
    assert.deepEqual(current.writes, []);
  });
});


test('a late first observation enforces the original standby preparation deadline', async () => {
  const started = Date.now() - 91 * 60000;
  const loading = { ...worker, actual_status: 'loading', intended_status: 'running', cur_state: 'running' };
  const state = { standbyBillingAt: Date.now(), standbyPreparationStartedAt: started, standbyRecruitingAt: started };
  await withFixture(fixture({ workers: [loading], detail: loading, state }), async current => {
    await maintainVastStandby();
    assert.equal(current.state.standbyWorkers[123].preparationStartedAt, started);
    assert.equal(current.state.standbyWorkers[123].preparing, false);
    assert.equal(current.writes.length, 1);
    assert.match(current.writes[0].path, /endptjobs/);
    assert.equal(current.writes[0].body.min_load, 0);
    assert.equal(current.writes[0].body.inactivity_timeout, 600);
    assert.ok(current.events.some(event => event.event === 'preparation_timeout' && event.instance_id === 123));
    assert.equal(current.inventoryCommands, 0);
  });
});

test('a demand-only worker first observed late adopts its original durable preparation deadline', async () => {
  const started = Date.now() - 91 * 60000;
  const loading = { ...worker, actual_status: 'loading', intended_status: 'running', cur_state: 'running' };
  const state = { standbyBillingAt: Date.now(), demandPreparationStartedAt: started };
  await withFixture(fixture({ workers: [loading], detail: loading, state }), async current => {
    await maintainVastStandby();
    assert.equal(current.state.standbyWorkers[123].preparationStartedAt, started);
    assert.equal(current.state.standbyWorkers[123].preparing, false);
    assert.equal(current.writes.length, 1);
    assert.match(current.writes[0].path, /endptjobs/);
    assert.equal(current.writes[0].body.min_load, 0);
    assert.equal(current.writes[0].body.inactivity_timeout, 600);
    assert.ok(current.events.some(event => event.event === 'preparation_timeout' && event.instance_id === 123));
    assert.equal(current.inventoryCommands, 0);
  });
});


const replacementGroup = { id: 48221, endpoint_id: 38350, template_hash: 'fixture', template_id: 1,
  gpu_ram: 24000, search_query: { dph_total: { lte: 0.4 }, gpu_ram: { gte: 24000 },
    cpu_ram: { gte: 32000 }, disk_space: { gte: 80 }, machine_id: { eq: 456 } } };
const replacementWorker = { ...worker, id: 124, machine_id: 457, gpu_ids: [790], image_uuid: 'replacement-image' };
const replacementOffer = { ...offer, id: 901, machine_id: 457, gpu_ids: [790], dph_total: 0.3 };
function unavailableFixture(extra = {}) {
  return fixture({ workers: [worker], state: preparedState(), offers: [{ ...offer, rentable: false }],
    groups: [replacementGroup], recruitmentOffers: [replacementOffer], ...extra });
}
function advanceCheck(current) { current.state.standbyCheckedAt = 0; }
const deletes = current => current.writes.filter(write => write.method === 'DELETE');
const capacityWrites = current => current.writes.filter(write => write.path.includes('/endptjobs/'));

test('the first clear unavailable check confirms, charges and replaces the worker without waiting for another cron tick', async () => {
  await withFixture(unavailableFixture({ deleteMakesGone: true,
    onProviderWrite: (current, write) => {
      if (write.method === 'DELETE') {
        assert.equal(current.state.replacementsToday, 1, 'Shared budget must be durable before deletion');
        assert.ok(current.events.some(event => event.event.includes('replacement') && event.instance_id === 123));
      }
    } }), async current => {
    await maintainVastStandby();
    assert.equal(current.events.filter(event => event.event === 'check_started').length, 1);
    assert.equal(deletes(current).length, 1);
    assert.equal(current.state.replacementsToday, 1);
    assert.equal(current.state.standbyWorkers[123], undefined);
    assert.ok(current.state.standbyPreparationStartedAt, 'Replacement receives a new preparation deadline');
    const exclusion = current.writes.find(write => write.path.includes('/autojobs/') && /machine_id.*notin.*456/.test(write.body.search_params ?? ''));
    assert.ok(exclusion, 'Replacement excludes the failed host');
    assert.ok(current.trace.indexOf('host_filter_write') < current.trace.indexOf('capacity_write'));
    assert.ok(current.trace.indexOf('provider:DELETE:123') < current.trace.lastIndexOf('provider_write'));
    assert.ok(capacityWrites(current).length > 0);
    assert.equal(capacityWrites(current).at(-1).body.inactivity_timeout, 5400);
    assert.ok(capacityWrites(current).every(write => write.body.min_load === 0));
  });
});

test('unknown or available API observations reset prior adverse evidence and never replace the worker', async () => {
  const at = Date.now() - 600000;
  const unavailableStreak = { identityKey: JSON.stringify([123, 456, [789]]), firstAt: at, lastAt: at, count: 1 };
  for (const offers of [[], [offer]]) await withFixture(unavailableFixture({ offers,
    state: preparedState({ unavailableStreak }) }), async current => {
    await maintainVastStandby();
    advanceCheck(current);
    await maintainVastStandby();
    assert.deepEqual(deletes(current), []);
    assert.deepEqual(capacityWrites(current), []);
    assert.ok(current.state.standbyWorkers[123]);
    assert.equal(current.state.standbyWorkers[123].unavailableStreak, undefined);
  });
});

test('queued renders, an expiring lease, or a render racing replacement intent veto deletion', async () => {
  for (const protection of ['queued', 'expired_lease', 'render_race']) {
    await withFixture(unavailableFixture(), async current => {
      if (protection === 'queued') current.busy = true;
      if (protection === 'expired_lease') current.expiredLease = true;
      if (protection === 'render_race') current.onStateSave = value => { value.busy = true; };
      await maintainVastStandby();
      assert.deepEqual(deletes(current), [], protection);
      assert.deepEqual(capacityWrites(current), [], protection);
      assert.ok(current.state.standbyWorkers[123], protection);
    });
  }
});

test('accepted deletion does not recruit until the individual old contract is confirmed gone', async () => {
  await withFixture(unavailableFixture(), async current => {
    await maintainVastStandby();
    assert.equal(deletes(current).length, 1);
    assert.equal(current.state.standbyReplacementPending.phase, 'remove');
    assert.equal(current.events.some(event => event.event === 'recruitment_started' && event.details.purpose === 'unavailable_gpu'), false,
      'Accepted DELETE alone must not recruit an overlapping worker');
    const settingsBeforeConfirmation = capacityWrites(current).length;
    current.workers = [];
    current.goneIds = new Set([123]);
    advanceCheck(current);
    await maintainVastStandby();
    assert.ok(capacityWrites(current).length > settingsBeforeConfirmation);
    assert.equal(current.state.replacementsToday, 1, 'Confirmation/replay cannot charge another replacement');
  });
});

test('a replacement worker gets the original bounded preparation window and sleeps immediately when ready', async () => {
  const cert = readFileSync(new URL('./fixtures/worker-test.cert.pem', import.meta.url), 'utf8');
  const key = readFileSync(new URL('./fixtures/worker-test.key.pem', import.meta.url), 'utf8');
  const secret = 'test-only-standby-secret-'.repeat(3);
  const server = createServer({ cert, key }, (request, response) => {
    assert.equal(request.headers.authorization, `Bearer ${secret}`);
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ ready: true, busy: false, active_job_ids: [], profile: 'standard', protocol: 1 }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const ready = { ...replacementWorker, actual_status: 'running', intended_status: 'running', cur_state: 'running',
      public_ipaddr: '127.0.0.1', ports: { '18290/tcp': [{ HostPort: String(server.address().port) }] } };
    const started = Date.now() - 5 * 60000;
    const state = { standbyBillingAt: Date.now(), standbyPreparationStartedAt: started, standbyRecruitingAt: started,
      standbyWorkers: {}, standbyReplacementPending: { instanceId: 123, machineId: 456, gpuIds: [789],
        requestedAt: started, removedAt: started, phase: 'recruit' } };
    await withFixture(fixture({ workers: [ready], detail: ready, offers: [replacementOffer], state }), async current => {
      process.env.CLIPWEAVE_WORKER_SECRET = secret;
      process.env.CLIPWEAVE_WORKER_TLS_CERT = cert;
      await maintainVastStandby();
      assert.equal(current.state.standbyWorkers[124].preparationStartedAt, started);
      assert.equal(current.state.standbyWorkers[124].preparing, false);
      assert.equal(current.state.standbyReplacementPending, undefined);
      assert.ok(current.events.some(event => event.event === 'worker_ready' && event.details.kind === 'cold_start'));
      assert.ok(current.events.some(event => event.event === 'sleep_requested' && event.instance_id === 124));
      assert.ok(current.writes.some(write => write.path === '/api/v0/instances/124/' && write.body.state === 'stopped'));
      assert.equal(capacityWrites(current).at(-1).body.inactivity_timeout, 600);
      assert.deepEqual(deletes(current), []);
    });
  } finally { await new Promise(resolve => server.close(resolve)); }
});


test('a charged removal intent survives a crash and replays even after the shared budget reaches its cap', async () => {
  await withFixture(unavailableFixture(), async current => {
    current.onProviderWrite = (_value, write) => {
      if (write.method === 'DELETE') throw new Error('simulated process crash before DELETE completed');
    };
    await assert.rejects(maintainVastStandby(), /simulated process crash/);
    assert.equal(current.state.replacementsToday, 1);
    assert.equal(current.state.standbyReplacementPending.instanceId, 123);
    assert.equal(current.state.standbyReplacementPending.phase, 'remove');
    assert.equal(current.state.standbyReplacementPending.removalMayHaveStarted, true,
      'A transport failure cannot prove that the destructive request was never sent');
    assert.ok(current.state.standbyReplacementPending.budgetReservation);
    current.state.replacementsToday = 2;
    current.state.attempts = 2;
    current.state.exhaustedUntil = Date.now() + 3600000;
    current.onProviderWrite = undefined;
    current.deleteMakesGone = true;
    advanceCheck(current);
    await maintainVastStandby();
    assert.equal(current.state.replacementsToday, 2, 'The already charged removal is replayed without another budget charge');
    assert.equal(deletes(current).length, 2, 'One failed request and one replayed request');
    assert.ok(capacityWrites(current).length > 0, 'A charged replacement can finish recruitment despite a newly full budget');
  });
});

test('failed replacement recruitment retries the same charged intent without extending its preparation clock', async () => {
  await withFixture(unavailableFixture({ deleteMakesGone: true }), async current => {
    current.failRecruitment = true;
    await maintainVastStandby().catch(() => undefined);
    assert.equal(deletes(current).length, 1);
    assert.equal(current.state.replacementsToday, 1);
    assert.equal(current.state.standbyReplacementPending.phase, 'recruit');
    const began = current.state.standbyPreparationStartedAt;
    assert.ok(began);
    const attemptsBeforeRetry = capacityWrites(current).length;
    current.failRecruitment = false;
    current.state.blocked = { 456: Date.now() - 1 };
    advanceCheck(current);
    await maintainVastStandby();
    assert.equal(deletes(current).length, 1, 'Recruitment failure must not trigger a second deletion');
    assert.equal(current.state.replacementsToday, 1);
    assert.equal(current.state.standbyPreparationStartedAt, began, 'A provider retry cannot extend the original 90-minute deadline');
    assert.ok(capacityWrites(current).length > attemptsBeforeRetry);
    assert.equal(capacityWrites(current).at(-1).body.inactivity_timeout, 5400);
    assert.ok(current.state.blocked[456] > Date.now(), 'A delayed retry refreshes the original host exclusion');
    const retryExclusion = current.writes.filter(write => write.path.includes('/autojobs/')).at(-1);
    assert.match(retryExclusion.body.search_params, /machine_id.*notin.*456/);
  });
});

test('a lost DELETE reply retains its charge and confirms disappearance before continuing recruitment', async () => {
  await withFixture(unavailableFixture({ deleteMakesGone: true, onProviderWrite: (_current, write) => {
    if (write.method === 'DELETE') throw new Error('simulated lost DELETE response');
  } }), async current => {
    await assert.rejects(maintainVastStandby(), /simulated lost DELETE response/);
    assert.equal(current.state.replacementsToday, 1, 'An uncertain destructive request cannot return its allowance');
    assert.equal(current.state.standbyReplacementPending.removalMayHaveStarted, true);
    const oldReservation = current.state.standbyReplacementPending.budgetReservation;
    assert.ok(oldReservation);
    assert.deepEqual(current.workers, [], 'The provider may have completed deletion before its reply was lost');
    current.onProviderWrite = undefined;
    advanceCheck(current);
    await maintainVastStandby();
    assert.equal(deletes(current).length, 1, 'Confirmed disappearance avoids a second destructive request');
    assert.equal(current.state.replacementsToday, 1, 'Continuation cannot reserve another replacement');
    assert.equal(current.state.standbyReplacementPending.phase, 'recruit');
    assert.ok(capacityWrites(current).length > 0);
    assert.equal(current.events.filter(event => event.event === 'worker_removed').length, 1);
  });
});

test('a full shared daily budget blocks a new proactive replacement', async () => {
  const state = { ...preparedState(), attempts: 2, replacementsToday: 2,
    replacementDay: new Date().toISOString().slice(0, 10), resetAt: Date.now() + 3600000,
    exhaustedUntil: Date.now() + 3600000 };
  await withFixture(unavailableFixture({ state }), async current => {
    await maintainVastStandby();
    assert.deepEqual(deletes(current), []);
    assert.deepEqual(capacityWrites(current), []);
    assert.equal(current.state.replacementsToday, 2);
    assert.ok(current.events.some(event => event.event === 'replacement_budget_exhausted'));
  });
});

test('a fresh available snapshot after replacement intent cancels deletion', async () => {
  await withFixture(unavailableFixture({ onEvent: (current, event) => {
    if (event.event === 'replacement_requested') current.offers = [offer];
  } }), async current => {
    await maintainVastStandby();
    assert.deepEqual(deletes(current), []);
    assert.deepEqual(capacityWrites(current), []);
    assert.equal(current.state.standbyReplacementPending, undefined);
    assert.equal(Number(current.state.replacementsToday ?? 0), 0, 'A cancelled replacement must release its daily allowance');
    assert.equal(Number(current.state.attempts ?? 0), 0, 'A cancelled replacement must release its hourly allowance');
    assert.ok(!current.state.exhaustedUntil || current.state.exhaustedUntil <= Date.now());
    assert.ok(current.events.some(event => event.event === 'replacement_cancelled' && event.details.reason === 'gpu_available_again'));
  });
});

test('a native autojob replacement inherits the original preparation deadline and receives the matching idle timeout', async () => {
  for (const minutesOld of [10, 91]) {
    const started = Date.now() - minutesOld * 60000;
    const loading = { ...replacementWorker, actual_status: 'loading', intended_status: 'running', cur_state: 'running' };
    const state = { standbyBillingAt: Date.now(), standbyPreparationStartedAt: started, standbyRecruitingAt: started,
      standbyWorkers: {}, standbyReplacementPending: { instanceId: 123, machineId: 456, gpuIds: [789],
        requestedAt: started, removedAt: started, phase: 'recruit' } };
    await withFixture(fixture({ workers: [loading], detail: loading, offers: [replacementOffer], state,
      groups: [replacementGroup] }), async current => {
      await maintainVastStandby();
      assert.equal(current.state.standbyWorkers[124].preparationStartedAt, started);
      assert.equal(current.state.standbyPreparationStartedAt, started, 'Native adoption cannot renew the preparation clock');
      assert.equal(current.state.standbyReplacementPending, undefined);
      const settings = capacityWrites(current);
      assert.ok(settings.length > 0, 'A natively recruited worker still needs the preparation timeout policy applied');
      assert.ok(settings.every(write => write.body.min_load === 0));
      assert.equal(settings.at(-1).body.inactivity_timeout, minutesOld < 90 ? 5400 : 600);
      assert.equal(current.state.standbyWorkers[124].preparing, minutesOld < 90);
      assert.deepEqual(deletes(current), []);
    });
  }
});


test('a native replacement observed before old-contract confirmation keeps its earlier preparation deadline on adoption', async () => {
  const loading = { ...replacementWorker, actual_status: 'loading', intended_status: 'running', cur_state: 'running' };
  const requested = Date.now() - 20 * 60000;
  const state = { ...preparedState(), replacementsToday: 1,
    standbyReplacementPending: { instanceId: 123, machineId: 456, gpuIds: [789], requestedAt: requested, phase: 'remove' } };
  await withFixture(fixture({ workers: [loading], detail: loading, offers: [replacementOffer], state,
    groups: [replacementGroup], missingStatuses: { 123: 503 } }), async current => {
    await maintainVastStandby();
    assert.equal(current.state.standbyReplacementPending.phase, 'remove');
    assert.ok(current.state.standbyWorkers[124], 'The native worker can be observed while old deletion confirmation is unavailable');
    const firstSeen = Date.now() - 11 * 60000;
    current.state.standbyWorkers[124].firstSeen = firstSeen;
    current.goneIds = new Set([123]);
    advanceCheck(current);
    await maintainVastStandby();
    assert.equal(current.state.standbyReplacementPending, undefined);
    assert.equal(current.state.standbyWorkers[124].firstSeen, firstSeen);
    assert.equal(current.state.standbyWorkers[124].preparationStartedAt, firstSeen,
      'Delayed confirmation cannot give an already preparing native worker a new 90-minute window');
    assert.equal(current.state.standbyWorkers[124].preparing, true);
    assert.equal(capacityWrites(current).at(-1).body.inactivity_timeout, 5400);
    assert.deepEqual(deletes(current), []);
  });
});

test('a fresh individual running state vetoes replacement despite stale stopped account listings', async () => {
  for (const stage of ['before_eligibility', 'after_intent']) {
    await withFixture(unavailableFixture({ deleteMakesGone: true }), async current => {
      const wake = value => { value.detail = { ...worker, actual_status: 'running', intended_status: 'running', cur_state: 'running' }; };
      if (stage === 'before_eligibility') wake(current);
      else current.onEvent = (value, event) => { if (event.event === 'replacement_requested') wake(value); };
      await maintainVastStandby();
      assert.deepEqual(deletes(current), [], stage);
      assert.ok(current.state.standbyWorkers[123], 'Fresh active-provider evidence protects the retained contract');
    });
  }
});

test('a possibly sent deletion replay still respects fresh individual running-state protection', async () => {
  const state = { ...preparedState(), replacementsToday: 1,
    standbyReplacementPending: { instanceId: 123, machineId: 456, gpuIds: [789], requestedAt: Date.now() - 10 * 60000,
      phase: 'remove', removalMayHaveStarted: true } };
  const running = { ...worker, actual_status: 'running', intended_status: 'running', cur_state: 'running' };
  await withFixture(unavailableFixture({ state, detail: running }), async current => {
    await maintainVastStandby();
    assert.deepEqual(deletes(current), [], 'A durable intent cannot authorize deletion of a freshly running contract');
    assert.equal(current.state.replacementsToday, 1);
    assert.ok(current.state.standbyReplacementPending, 'Unconfirmed deletion remains recorded for safe follow-up');
    assert.ok(current.state.standbyWorkers[123]);
  });
});


test('a negative discovery followed by unknown confirmation preserves the worker on the same cron call', async () => {
  for (const failure of ['missing_offer', 'provider_error']) {
    await withFixture(unavailableFixture({ onEvent: (current, event) => {
      if (event.event !== 'replacement_requested') return;
      if (failure === 'missing_offer') current.offers = [];
      else current.missingStatuses = { 123: 503 };
    } }), async current => {
      await maintainVastStandby();
      assert.equal(current.events.filter(event => event.event === 'check_started').length, 1);
      assert.deepEqual(deletes(current), [], failure);
      assert.ok(current.state.standbyWorkers[123], failure);
      assert.equal(current.state.standbyReplacementPending, undefined);
      assert.equal(Number(current.state.replacementsToday ?? 0), 0, 'Unknown confirmation cannot consume the daily allowance');
      assert.equal(Number(current.state.attempts ?? 0), 0, 'Unknown confirmation cannot consume the hourly allowance');
      assert.equal(current.events.some(event => event.event === 'worker_removal_requested'), false);
      current.onEvent = undefined;
      current.offers = [{ ...offer, rentable: false }];
      current.missingStatuses = undefined;
      current.deleteMakesGone = true;
      advanceCheck(current);
      await maintainVastStandby();
      assert.equal(deletes(current).length, 1, 'Fresh evidence can still trigger a later same-day replacement');
      assert.equal(current.state.replacementsToday, 1);
    });
  }
});

test('two cancelled reservations do not exhaust the allowance for a later real replacement', async () => {
  await withFixture(unavailableFixture({ onEvent: (current, event) => {
    if (event.event === 'replacement_requested') current.offers = [offer];
  } }), async current => {
    for (let attempt = 0; attempt < 2; attempt++) {
      current.offers = [{ ...offer, rentable: false }];
      advanceCheck(current);
      await maintainVastStandby();
      assert.equal(current.state.standbyReplacementPending, undefined);
      assert.equal(Number(current.state.replacementsToday ?? 0), 0);
      assert.equal(Number(current.state.attempts ?? 0), 0);
      assert.deepEqual(deletes(current), []);
    }
    current.onEvent = undefined;
    current.offers = [{ ...offer, rentable: false }];
    current.deleteMakesGone = true;
    advanceCheck(current);
    await maintainVastStandby();
    assert.equal(deletes(current).length, 1);
    assert.equal(current.state.replacementsToday, 1);
    assert.equal(current.events.some(event => event.event === 'replacement_budget_exhausted'), false);
  });
});

test('a final provider-state veto before any DELETE releases the reservation and permits future recovery', async () => {
  await withFixture(unavailableFixture({ onEvent: (current, event) => {
    if (event.event === 'worker_removal_intent') current.detail = {
      ...worker, actual_status: 'running', intended_status: 'running', cur_state: 'running',
    };
  } }), async current => {
    await maintainVastStandby();
    assert.deepEqual(deletes(current), []);
    assert.equal(current.state.standbyReplacementPending, undefined);
    assert.equal(Number(current.state.replacementsToday ?? 0), 0);
    assert.equal(Number(current.state.attempts ?? 0), 0);
    current.onEvent = undefined;
    current.detail = worker;
    current.deleteMakesGone = true;
    advanceCheck(current);
    await maintainVastStandby();
    assert.equal(deletes(current).length, 1);
    assert.equal(current.state.replacementsToday, 1);
  });
});

test('a render arriving after the durable deletion marker still returns allowance when final admission vetoes DELETE', async () => {
  await withFixture(unavailableFixture({ onStateSave: current => {
    if (current.state.standbyReplacementPending?.removalMayHaveStarted) current.busy = true;
  } }), async current => {
    await maintainVastStandby();
    assert.ok(current.stateSaves.some(saved => saved.standbyReplacementPending?.removalMayHaveStarted),
      'The render race must occur after the durable pre-DELETE marker');
    assert.deepEqual(deletes(current), [], 'Fresh admission must still veto the external deletion');
    assert.equal(current.state.standbyReplacementPending, undefined,
      'A definite protected result proves that this new intent did not send DELETE');
    assert.equal(Number(current.state.replacementsToday ?? 0), 0);
    assert.equal(Number(current.state.attempts ?? 0), 0);
    current.onStateSave = undefined;
    current.busy = false;
    current.deleteMakesGone = true;
    advanceCheck(current);
    await maintainVastStandby();
    assert.equal(deletes(current).length, 1);
    assert.equal(current.state.replacementsToday, 1);
  });
});

test('a temporarily missing list row cannot commit replacement allowance while the individual contract still exists', async () => {
  await withFixture(unavailableFixture({ onEvent: (current, event) => {
    if (event.event === 'replacement_requested') current.workers = [];
  } }), async current => {
    await maintainVastStandby();
    assert.deepEqual(deletes(current), [], 'A list omission is not a destructive request');
    assert.ok(current.state.standbyWorkers[123], 'The individual contract is still present');
    assert.equal(current.state.standbyReplacementPending, undefined);
    assert.equal(Number(current.state.replacementsToday ?? 0), 0);
    assert.equal(Number(current.state.attempts ?? 0), 0);
    assert.equal(current.events.some(event => event.event === 'worker_removed'), false);
    current.onEvent = undefined;
    current.workers = [worker];
    current.offers = [offer];
    advanceCheck(current);
    await maintainVastStandby();
    assert.equal(Number(current.state.replacementsToday ?? 0), 0, 'A later available observation cannot inherit a committed phantom replacement');
    assert.deepEqual(deletes(current), []);
  });
});

test('a rate-limited provider read records safe diagnostic fields and cannot spend replacement allowance', async () => {
  await withFixture(unavailableFixture({ instanceListStatus: 429 }), async current => {
    await assert.rejects(maintainVastStandby(), /429/);
    const failure = current.events.find(event => event.event === 'check_failed');
    assert.ok(failure, 'Failed checks must retain diagnostic evidence');
    assert.equal(failure.details.provider_http_status, 429);
    assert.equal(failure.details.provider_method, 'GET');
    assert.equal(failure.details.provider_endpoint, '/api/v1/instances/');
    assert.equal(failure.details.error_category, 'provider_rejected');
    assert.equal(failure.details.retry_after_seconds, 2);
    assert.doesNotMatch(JSON.stringify(failure.details), /provider-error-body-secret|query-secret|Authorization|Bearer/);
    assert.equal(Number(current.state.replacementsToday ?? 0), 0);
    assert.deepEqual(deletes(current), []);
    current.instanceListStatus = 200;
    current.deleteMakesGone = true;
    advanceCheck(current);
    await maintainVastStandby();
    assert.equal(deletes(current).length, 1);
    assert.equal(current.state.replacementsToday, 1);
  });
});

test('a failed read after a removal audit releases an unattempted reservation without losing the provider failure', async () => {
  await withFixture(unavailableFixture({ onEvent: (current, event) => {
    if (event.event === 'worker_removal_intent') current.instanceListStatus = 429;
  } }), async current => {
    await assert.rejects(maintainVastStandby(), /429/);
    assert.deepEqual(deletes(current), []);
    assert.equal(current.state.standbyReplacementPending, undefined);
    assert.equal(Number(current.state.replacementsToday ?? 0), 0);
    assert.equal(Number(current.state.attempts ?? 0), 0);
    assert.equal(current.events.find(event => event.event === 'check_failed').details.provider_http_status, 429);
    current.onEvent = undefined;
    current.instanceListStatus = 200;
    current.deleteMakesGone = true;
    advanceCheck(current);
    await maintainVastStandby();
    assert.equal(deletes(current).length, 1);
    assert.equal(current.state.replacementsToday, 1);
  });
});

test('an explicitly re-enabled checker respects the last rendered worker 10-minute warm window',async()=>{
  const secret='warm-window-test-'.repeat(3),key=readFileSync(new URL('./fixtures/worker-test.key.pem',import.meta.url),'utf8'),cert=readFileSync(new URL('./fixtures/worker-test.cert.pem',import.meta.url),'utf8');
  const server=createServer({key,cert},(request,response)=>{response.setHeader('Content-Type','application/json');response.end(JSON.stringify({ready:true,busy:false,active_job_ids:[],profile:'standard',protocol:1}));});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{
    for(const minutes of [9,11]){
      const ready={...worker,actual_status:'running',intended_status:'running',cur_state:'running',public_ipaddr:'127.0.0.1',ports:{'18290/tcp':[{HostPort:String(server.address().port)}]}};
      await withFixture(fixture({workers:[ready],detail:ready,state:{...preparedState(),standbyPreparationStartedAt:Date.now()-5*60_000},lastRenderedAt:new Date(Date.now()-minutes*60_000).toISOString()}),async current=>{
        process.env.CLIPWEAVE_WORKER_SECRET=secret;process.env.CLIPWEAVE_WORKER_TLS_CERT=cert;
        const result=await maintainVastStandby();
        const stops=current.writes.filter(write=>write.path==='/api/v0/instances/123/'&&write.body?.state==='stopped');
        assert.equal(stops.length,minutes<10?0:1);
        assert.equal(result.workers[0].status,minutes<10?'warm_after_render':'sleep_requested');
      });
    }
  }finally{await new Promise(resolve=>server.close(resolve));}
});
