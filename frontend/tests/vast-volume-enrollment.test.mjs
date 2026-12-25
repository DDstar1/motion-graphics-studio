import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareVastModelVolume, getVastModelVolumeBudget, parkVastModelInstances, getVastRetainedWorkerCount } from '../src/lib/server/vast-volume-enrollment.ts';
import { summarizeVastVolumeBudget } from '../src/lib/vast-volume-budget.ts';
import { routeVastWorker, prepareVastRecruitmentForDemand, refreshVastRecruitmentPreferences, parkVastWorkers, removeVastStandby, updateStartupHostExclusions } from '../src/lib/server/vast-render.ts';
import { vastModelVolumeMount } from '../src/lib/vast-model-volume-policy.ts';
import { PERSISTENT_VOLUMES } from '../src/lib/vast-model-volume-policy.ts';
// Production has persistent volumes off; these tests cover the volume logic itself.
PERSISTENT_VOLUMES.enabled = true;

async function fixture(run, overrides = {}) {
  const saved = { ...process.env }, originalFetch = globalThis.fetch;
  const value = { state: { version: 1, known: {}, reservations: {} }, lease: null, owned: [], instances: [], instanceWrites: [], creates: [], events: [], charge: 4, ...overrides };
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: 'https://budget-test.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'test',
    VASTAI_API_KEY: 'test', VAST_MODEL_VOLUMES_ENABLED: 'true', VAST_REQUIRE_MODEL_VOLUME: 'false' });
  for (const worker of value.legacyCaches ?? []) {
    value.state.instances ??= {};
    value.state.instances[worker.id] = { hourlyUsd: worker.storage_total_cost, lastSeenAt: Date.now(),
      machineId: worker.machine_id, sizeGb: worker.disk_space, label: worker.label, retained: true };
  }
  globalThis.fetch = async (raw, options = {}) => {
    const url = new URL(raw), method = options.method ?? 'GET', body = options.body ? JSON.parse(options.body) : {};
    if (url.hostname === 'budget-test.supabase.co') {
      if (url.pathname.endsWith('/comfyTR_vast_worker_events')) {
        if (method === 'POST') { value.events.push(body); return Response.json({}); }
        return Response.json([]);
      }
      if (url.pathname.endsWith('/comfyTR_render_jobs')) return Response.json(value.activeJobs ?? []);
      if (url.pathname.endsWith('/comfyTR_vast_startup_watchdog')) {
        const profile = url.searchParams.get('profile')?.replace(/^eq\./, '') ?? 'standard';
        value.maintenanceReads = (value.maintenanceReads ?? 0) + 1;
        value.onMaintenanceRead?.(profile, value);
        if (value.maintenanceError === true || value.maintenanceError === profile)
          return Response.json({ message: 'Synthetic maintenance lookup failure' }, { status: 503 });
        if (value.maintenanceMissing === profile) return Response.json(null);
        return Response.json({ lease_until: value.maintenanceUntil?.[profile] ?? new Date(0).toISOString() });
      }
      assert.ok(url.pathname.endsWith('/comfyTR_vast_volume_budget'));
      if (method === 'GET') return Response.json({ id: 'models', state: value.state, budget_usd: value.budget ?? 35, ...value.lease });
      if (body.lease_token) {
        if (value.lease && Date.parse(value.lease.lease_until) > Date.now()) return Response.json(null);
        value.lease = { lease_token: body.lease_token, lease_until: body.lease_until };
        return Response.json({ state: structuredClone(value.state), budget_usd: value.budget ?? 35 });
      }
      if (url.searchParams.get('lease_token') !== `eq.${value.lease?.lease_token}`) return Response.json(null);
      if (body.state) {
        value.state = structuredClone(body.state); value.lease.lease_until = body.lease_until;
        value.onSave?.(value);
        return Response.json({ id: 'models' });
      }
      if (body.lease_token === null) value.lease = null;
      return Response.json({});
    }
    if (url.pathname === '/api/v0/volumes') {
      assert.equal(method, 'GET'); assert.equal(url.searchParams.get('type'), 'all_volume');
      return Response.json({ volumes: value.owned });
    }
    if (url.pathname === '/api/v1/instances/') return Response.json(value.instanceInventory ?? { instances: value.workers ?? value.instances });
    if (/^\/api\/v0\/instances\/\d+\/$/.test(url.pathname)) {
      const id = Number(url.pathname.split('/').at(-2)), instance = value.instances.find(row => row.id === id);
      if (method === 'GET') return value.instanceDetail ? value.instanceDetail(id) : Response.json({ instances: instance ?? null });
      value.instanceWrites.push({ id, method, body });
      assert.equal(value.lease !== null, true, 'Provider writes require a shared budget lease');
      await value.beforeInstanceWrite?.();
      if (method === 'PUT') {
        assert.equal(value.state.instances[id].retained, true, 'Reserve cache cost before stopping');
        assert.deepEqual(body, { state: 'stopped' }, 'Retention must never wake a GPU');
        instance.actual_status = 'exited';
      } else if (method === 'DELETE') value.instances = value.instances.filter(row => row.id !== id);
      return Response.json({ success: true });
    }
    if (url.pathname === '/api/v0/volumes/search/') {
      assert.equal(method, 'POST');
      if (body.machine_id.in) return Response.json({ offers: body.machine_id.in
        .filter(machine => !value.unsupportedMachines?.includes(machine)).map(machine => {
          const hourly = (value.storageCharges?.[machine] ?? value.charge) / 744;
          return { id: machine + 100, machine_id: machine, disk_space: 1000,
            storage_cost: hourly * 720 / body.allocated_storage, storage_total_cost: hourly };
        }) });
      if (value.unsupportedMachines?.includes(body.machine_id.eq)) return Response.json({ offers: [] });
      const hourly = (value.storageCharges?.[body.machine_id.eq] ?? value.charge) / 744;
      return Response.json({ offers: [{ id: body.machine_id.eq + 100, machine_id: body.machine_id.eq, disk_space: 1000,
        storage_cost: hourly * 720 / body.allocated_storage, storage_total_cost: hourly }] });
    }
    if (url.pathname === '/api/v0/volumes/') {
      assert.equal(method, 'PUT'); value.creates.push(body);
      const reservation = value.state.reservations[body.name];
      assert.equal(reservation.requestMayHaveStarted, true, 'Reserve and persist request intent before spending');
      assert.ok(summarizeVastVolumeBudget(value.state).projected_monthly_usd <= 35);
      await value.beforeCreate?.(value);
      if (value.timeout) throw new Error('Fixture uncertain provider response');
      const volume = { id: 500 + value.creates.length, machine_id: body.id - 100, label: body.name,
        disk_space: body.size, storage_total_cost: reservation.hourlyUsd, status: 'created', instances: [] };
      if (value.hidden) value.hiddenVolume = volume; else value.owned.push(volume);
      return Response.json({ success: true, volume_id: volume.id });
    }
    if (value.onOtherRequest) return value.onOtherRequest(url, method, body, options);
    throw new Error(`Unexpected mutation or request: ${method} ${url.pathname}`);
  };
  try { await run(value); }
  finally {
    globalThis.fetch = originalFetch;
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
}

test('concurrent Standard and Enhanced requests cannot both spend the same remaining allowance', async () => {
  await fixture(async value => {
    let resume, reached;
    const gate = new Promise(resolve => { resume = resolve; });
    const reachedCreate = new Promise(resolve => { reached = resolve; });
    value.beforeCreate = async () => { reached(); await gate; };
    const first = prepareVastModelVolume('standard', 1, true);
    await reachedCreate;
    assert.equal((await prepareVastModelVolume('enhanced', 2, true)).status, 'lease_busy');
    resume();
    assert.equal((await first).status, 'created');
    assert.equal((await prepareVastModelVolume('enhanced', 2, true)).status, 'budget_exceeded');
    assert.equal(value.creates.length, 1);
    assert.equal((await getVastModelVolumeBudget()).summary.projected_monthly_usd, 4);
  }, {budget:7});
});

const cacheWorker = (id, monthly = 16, extra = {}) => ({ id, machine_id: id + 10,
  label: 'clipweave-minimax-h3:38350:48221', actual_status: 'running', disk_space: 80,
  storage_total_cost: monthly / 744, ...extra });

test('idle caches stop under the shared lease and prevent a volume purchase over the combined cap', async () => {
  await fixture(async value => {
    const result = await parkVastModelInstances('standard', 'clipweave-minimax-h3:38350:');
    assert.deepEqual(result.retained, [1]);
    assert.equal(result.budget.projected_monthly_usd, 16);
    assert.equal((await prepareVastModelVolume('enhanced', 2, true)).status, 'budget_exceeded');
    assert.equal(value.creates.length, 0);
    assert.equal((await parkVastModelInstances('standard', 'clipweave-minimax-h3:38350:')).budget.projected_monthly_usd, 16);
    assert.equal(value.instanceWrites.every(row => row.method === 'PUT'), true);
  }, { instances: [cacheWorker(1)], legacyCaches: [cacheWorker(1)], budget:19 });
});

test('previously enrolled legacy disks stay protected while new caches use separate volumes', async () => {
  await fixture(async value => {
    let result = await parkVastModelInstances('standard', 'clipweave-minimax-h3:38350:');
    assert.deepEqual(result.retained, [1, 2]);
    assert.deepEqual(result.destroyed, [3]);
    assert.equal(result.budget.projected_monthly_usd, 32);
    value.instances[0].storage_total_cost = 40 / 744;
    result = await parkVastModelInstances('standard', 'clipweave-minimax-h3:38350:');
    assert.deepEqual(result.retained, [1, 2], 'Already retained caches survive price changes');
    assert.deepEqual(result.destroyed, []);
  }, { instances: [cacheWorker(1), cacheWorker(2), cacheWorker(3)], legacyCaches: [cacheWorker(1), cacheWorker(2)] });
});

test('cache retention and a concurrent volume allocation cannot spend the same allowance', async () => {
  await fixture(async value => {
    let resume, reached;
    const gate = new Promise(resolve => { resume = resolve; });
    const reachedStop = new Promise(resolve => { reached = resolve; });
    value.beforeInstanceWrite = async () => { reached(); await gate; };
    const parking = parkVastModelInstances('standard', 'clipweave-minimax-h3:38350:');
    await reachedStop;
    assert.equal((await prepareVastModelVolume('enhanced', 2, true)).status, 'lease_busy');
    resume();
    assert.deepEqual((await parking).retained, [1]);
    assert.equal((await prepareVastModelVolume('enhanced', 2, true)).status, 'budget_exceeded');
    assert.equal(value.creates.length, 0);
  }, { instances: [cacheWorker(1)], legacyCaches: [cacheWorker(1)], budget:19 });
});

test('truncated provider inventory cannot authorize storage spending or instance deletion', async () => {
  await fixture(async value => {
    assert.equal((await getVastModelVolumeBudget()).available, false);
    assert.equal((await prepareVastModelVolume('standard', 1, true)).status, 'unavailable');
    assert.equal((await parkVastModelInstances('standard', 'clipweave-minimax-h3:38350:')).unavailable, true);
    assert.equal(value.instanceWrites.length, 0);
    assert.equal(value.creates.length, 0);
  }, { instanceInventory: { instances: Array.from({ length: 25 }, (_, i) => cacheWorker(i + 1)) } });
});

test('active work, lost leases and unknown storage pricing defer all instance mutations', async () => {
  await fixture(async value => {
    assert.deepEqual((await parkVastModelInstances('standard', 'clipweave-minimax-h3:38350:')).deferred, [1]);
    assert.equal(value.instanceWrites.length, 0);
  }, { instances: [cacheWorker(1)], activeJobs: [{ id: 'live-job' }] });
  await fixture(async value => {
    value.onSave = () => { value.lease = { lease_token: 'new-owner', lease_until: new Date(Date.now() + 120_000).toISOString() }; };
    await parkVastModelInstances('standard', 'clipweave-minimax-h3:38350:');
    assert.equal(value.instanceWrites.length, 0);
    assert.equal(value.lease.lease_token, 'new-owner');
  }, { instances: [cacheWorker(1)] });
  await fixture(async value => {
    const result = await parkVastModelInstances('standard', 'clipweave-minimax-h3:38350:');
    assert.equal(result.unavailable, true);
    assert.equal(value.instanceWrites.length, 0);
    assert.equal((await prepareVastModelVolume('standard', 1, true)).status, 'unavailable');
  }, { instances: [cacheWorker(1, 0, { actual_status: 'exited', storage_total_cost: null })] });
});

test('preview reserves no money and existing volumes are reused without another create', async () => {
  await fixture(async value => {
    assert.equal((await prepareVastModelVolume('standard', 1, false)).status, 'preview');
    assert.equal(Object.keys(value.state.reservations).length, 0);
    assert.equal(value.creates.length, 0);
    assert.equal((await prepareVastModelVolume('standard', 1, true)).status, 'created');
    assert.equal((await prepareVastModelVolume('standard', 1, true)).status, 'reused');
    assert.equal(value.creates.length, 1);
    assert.ok(value.events.some(event => event.event === 'model_volume_created'));
  });
});

test('uncertain provider writes retain their reservation and cannot be repeated on retry', async () => {
  await fixture(async value => {
    assert.equal((await prepareVastModelVolume('standard', 1, true)).status, 'unconfirmed');
    value.timeout = false;
    assert.equal((await prepareVastModelVolume('standard', 1, true)).status, 'unconfirmed');
    assert.equal((await prepareVastModelVolume('enhanced', 2, true)).status, 'budget_exceeded');
    assert.equal(value.creates.length, 1);
    assert.equal((await getVastModelVolumeBudget()).summary.reserved_monthly_usd, 4);
  }, { timeout: true, budget:7 });
});

test('delayed provider visibility reconciles by exact machine and label without charging twice', async () => {
  await fixture(async value => {
    assert.equal((await prepareVastModelVolume('standard', 1, true)).status, 'unconfirmed');
    value.owned.push(value.hiddenVolume);
    const recovered = await prepareVastModelVolume('standard', 1, true);
    assert.equal(recovered.status, 'reused'); assert.equal(value.creates.length, 1);
    assert.equal(recovered.budget.reserved_monthly_usd, 0);
    assert.equal(recovered.budget.projected_monthly_usd, 4);
  }, { hidden: true });
});

test('unpriced account storage blocks additional allocation instead of being treated as free', async () => {
  await fixture(async value => {
    assert.equal((await prepareVastModelVolume('standard', 1, true)).status, 'unavailable');
    assert.equal(value.creates.length, 0);
  }, { owned: [{ id: 77, storage_total_cost: null, instances: [9] }] });
});

test('live inventory permits replacing a previously settled volume that is no longer owned', async () => {
  await fixture(async value => {
    await prepareVastModelVolume('standard', 1, false);
    value.owned = [];
    assert.equal((await prepareVastModelVolume('standard', 1, true)).status, 'created');
    assert.equal(value.creates.length, 1);
  }, { owned: [{ id: 7, machine_id: 1, label: 'clipweave_h3_models_standard_m1', status: 'created',
    disk_space: 80, storage_total_cost: 20 / 744, instances: [] }] });
});

test('a lost budget lease vetoes the provider write and cannot release its replacement lease', async () => {
  await fixture(async value => {
    value.onSave = () => {
      if (Object.values(value.state.reservations).some(r => r.requestMayHaveStarted))
        value.lease = { lease_token: 'another-owner', lease_until: new Date(Date.now() + 120_000).toISOString() };
    };
    assert.equal((await prepareVastModelVolume('standard', 1, true)).status, 'unavailable');
    assert.equal(value.creates.length, 0);
    assert.equal(value.lease.lease_token, 'another-owner');
  });
});

function recruitment(value, endpointId) {
  Object.assign(process.env, { VAST_INT8_ENDPOINT_ID: String(endpointId), VAST_INT8_ENDPOINT_NAME: 'clipweave-minimax-h3',
    CLIPWEAVE_WORKER_AUTH: 'false', VAST_INT8_MAX_WORKERS: '1' });
  value.preferences = [];
  value.onOtherRequest = (url, method, body) => {
    if (url.pathname.includes('/instances/')) return Response.json({ instances: value.workers ?? [] });
    if (url.pathname === '/api/v0/autojobs/') return Response.json({ results: [{ id: 44, endpoint_id: endpointId,
      launch_args: value.groupLaunchArgs ?? '--disk 80', search_query: value.groupQuery ?? { gpu_ram: { gte: 24000 }, disk_space: { gte: 80 }, dph_total: { lte: .45 } } }] });
    if (url.pathname === '/api/v0/autojobs/44/') { value.preferences.push(body); return Response.json({ success: true }); }
    if (url.pathname.includes('/bundles/')) {
      const query = JSON.parse(url.searchParams.get('q'));
      const offers = value.recruitOffers ?? [{ id: 1001, machine_id: 1, dph_total: query.allocated_storage === 40 ? .19 : .2,
        verified: true, inet_down_cost: 0 }];
      // Render GPUs are datacenter-only; the fixture hosts are datacenter hosts.
      return Response.json({ offers: offers.map(row => ({ datacenter: true, ...row }))
        .filter(row => !query.machine_id?.in || query.machine_id.in.includes(row.machine_id)) });
    }
    if (url.pathname.includes('/endptjobs/')) {
      if (method === 'PUT') { (value.capacityWrites ??= []).push(body); return Response.json({ success: value.endpointState !== 'stopped' }); }
      return Response.json({ result: { endpoint_state: value.endpointState ?? 'active', api_key: 'test',
        max_workers: 1, cold_workers: 0, inactivity_timeout: 5400 } });
    }
    if (url.pathname === '/api/v0/users/current/') return Response.json({ credit: value.credit ?? 10 });
    if (url.pathname === '/route/') { value.routed = (value.routed ?? 0) + 1; return Response.json({ request_idx: 1 }); }
    throw new Error(`Unexpected recruitment request ${method} ${url.pathname}`);
  };
}

test('only submitted demand creates a volume, and pairs it with the same machine before routing', async () => {
  await fixture(async value => {
    recruitment(value, 61001);
    await refreshVastRecruitmentPreferences('standard');
    assert.equal(value.creates.length, 0, 'Inspection cannot spend the storage allowance');
    await routeVastWorker('standard', 0, 1);
    assert.equal(value.creates.length, 1);
    assert.equal(vastModelVolumeMount(value.preferences.at(-1).launch_args).id, 501);
    assert.match(value.preferences.at(-1).search_params, /machine_id = 1/);
    assert.match(value.preferences.at(-1).search_params, /disk_space >= 40/);
    await routeVastWorker('standard', 1, 1);
    assert.equal(value.creates.length, 1, 'Router retries cannot create another volume');
  });
});

test('an explicit operator override permits legacy local-disk recruitment without overspending storage', async () => {
  await fixture(async value => {
    recruitment(value, 61002);
    await routeVastWorker('standard', 0, 1);
    assert.equal(value.creates.length, 0);
    assert.equal(vastModelVolumeMount(value.preferences.at(-1).launch_args), null);
    assert.match(value.preferences.at(-1).search_params, /disk_space >= 80/);
    assert.ok(value.events.some(event => event.event === 'model_volume_budget_skipped'));
  }, { owned: [{ id: 77, storage_total_cost: 32 / 744, label: 'other_storage', status: 'created', instances: [] }] });
});

test('an already allocated starting worker does not acquire another volume on each poll', async () => {
  await fixture(async value => {
    recruitment(value, 61003);
    value.workers = [{ id: 9, machine_id: 1, label: 'clipweave-minimax-h3:61003:44',
      actual_status: 'loading', intended_status: 'running' }];
    await routeVastWorker('standard', 0, 1);
    assert.equal(value.creates.length, 0);
  });
});

test('an unfunded stopped endpoint cannot buy storage before activation is rejected', async () => {
  await fixture(async value => {
    recruitment(value, 61004); value.endpointState = 'stopped'; value.credit = .9;
    await assert.rejects(routeVastWorker('standard', 0, 1), /could not update endpoint capacity/);
    assert.equal(value.creates.length, 0);
    assert.equal(Object.keys(value.state.reservations).length, 0);
  });
});

test('real demand preserves enrolled cold workers within the existing pool ceiling', async () => {
  await fixture(async value => {
    recruitment(value, 61005); process.env.VAST_INT8_MAX_WORKERS = '2';
    const result = await parkVastModelInstances('standard', 'clipweave-minimax-h3:61005:');
    assert.deepEqual(result.retained, [1, 2]);
    assert.equal(await getVastRetainedWorkerCount('clipweave-minimax-h3:61005:', 1), 1);
    await routeVastWorker('standard', 0, 1);
    assert.equal(value.capacityWrites.at(-1).max_workers, 2);
    assert.equal(value.capacityWrites.at(-1).cold_workers, 2);
    assert.equal(value.creates.length, 0);
    value.instances = [];
    assert.equal(await getVastRetainedWorkerCount('clipweave-minimax-h3:61005:', 2), 0,
      'Missing cache commitments must not recruit a proactive replacement');
  }, { instances: [cacheWorker(1, 16, { label: 'clipweave-minimax-h3:61005:44' }),
    cacheWorker(2, 16, { label: 'clipweave-minimax-h3:61005:44' })],
    legacyCaches: [cacheWorker(1, 16, { label: 'clipweave-minimax-h3:61005:44' }),
      cacheWorker(2, 16, { label: 'clipweave-minimax-h3:61005:44' })] });
});

test('idle cleanup suspends native autoscaling and preserves enrolled disks', async () => {
  await fixture(async value => {
    recruitment(value, 61006); process.env.VAST_STANDBY_MODE = 'disabled';
    delete process.env.VAST_BF16_ENDPOINT_ID;
    const result = await parkVastWorkers();
    assert.deepEqual(result.retained, [1]);
    assert.deepEqual(result.destroyed, []);
    assert.deepEqual(value.capacityWrites.at(-1), { min_load: 0, inactivity_timeout: 1200,
      max_workers: 0, cold_workers: 0, endpoint_state: 'suspended' });
  }, { instances: [cacheWorker(1, 16, { label: 'clipweave-minimax-h3:61006:44' })],
    legacyCaches: [cacheWorker(1, 16, { label: 'clipweave-minimax-h3:61006:44' })] });
});

test('new worker disks are removed after idle while independent model volumes remain owned',async()=>{
  await fixture(async value=>{
    const result=await parkVastModelInstances('standard','clipweave-minimax-h3:38350:');
    assert.deepEqual(result.retained,[]); assert.deepEqual(result.destroyed,[1]);
    assert.equal(value.owned.length,1);
    assert.equal(result.budget.projected_monthly_usd,16);
  },{instances:[cacheWorker(1)],owned:[{id:77,machine_id:11,label:'clipweave_h3_models_standard_m11',
    disk_space:80,storage_total_cost:16/744,status:'created',instances:[1]}]});
});

test('new GPU recruitment prefers a mounted independent volume when budget permits',async()=>{
  await fixture(async value=>{
    delete process.env.VAST_REQUIRE_MODEL_VOLUME;
    recruitment(value,61007);
    await prepareVastRecruitmentForDemand('standard',1);
    assert.equal(value.creates.length,1);
    assert.equal(vastModelVolumeMount(value.preferences.at(-1).launch_args).id,501);
    assert.match(value.preferences.at(-1).search_params,/disk_space >= 40/);
    assert.equal(value.routed??0,0);
  });
});

test('a cheaper GPU without storage is skipped in favor of a compatible volume host',async()=>{
  await fixture(async value=>{
    delete process.env.VAST_REQUIRE_MODEL_VOLUME;
    recruitment(value,61008);
    await prepareVastRecruitmentForDemand('standard',1);
    assert.equal(value.creates.length,1);
    assert.equal(value.creates[0].name,'clipweave_h3_models_standard_m2');
    assert.match(value.preferences.at(-1).search_params,/machine_id = 2/);
    assert.ok(vastModelVolumeMount(value.preferences.at(-1).launch_args));
  },{unsupportedMachines:[1],recruitOffers:[{id:1001,machine_id:1,dph_total:.2,verified:true},
    {id:1002,machine_id:2,dph_total:.21,verified:true}]});
});

test('a full persistent budget selects a sufficient temporary disk without buying a volume',async()=>{
  await fixture(async value=>{
    delete process.env.VAST_REQUIRE_MODEL_VOLUME;
    recruitment(value,61009);
    const selected=await prepareVastRecruitmentForDemand('standard',1);
    assert.equal(selected.volume,null);assert.equal(selected.temporaryDiskGb,120);
    assert.equal(vastModelVolumeMount(value.preferences.at(-1).launch_args),null);
    assert.match(value.preferences.at(-1).search_params,/disk_space >= 120/);
    assert.equal(value.events.find(e=>e.event==='recruitment_ranked').details.storage_mode,'temporary');
    assert.equal(value.creates.length,0); assert.equal(value.routed??0,0);
    assert.equal(value.capacityWrites?.length??0,0);
  },{owned:[{id:77,storage_total_cost:32/744,label:'other_storage',status:'created',instances:[]}]});
});

test('existing starting capacity preserves its binding without buying a second volume',async()=>{
  await fixture(async value=>{
    delete process.env.VAST_REQUIRE_MODEL_VOLUME;
    recruitment(value,61010);
    value.workers=[{id:9,machine_id:1,label:'clipweave-minimax-h3:61010:44',actual_status:'loading',intended_status:'running'}];
    await prepareVastRecruitmentForDemand('standard',1);
    assert.equal(value.creates.length,0); assert.equal(value.preferences.length,0);
    assert.equal(value.routed??0,0);
  });
});

test('failed-host exclusion keeps its volume pinned rather than exposing unmounted fallback capacity',async()=>{
  await fixture(async value=>{
    delete process.env.VAST_REQUIRE_MODEL_VOLUME;
    recruitment(value,61011);
    value.groupLaunchArgs='--disk 40 --link-volume 77 --mount-path /runpod-volume/runpod-slim/ComfyUI/models';
    value.groupQuery={gpu_ram:{gte:24000},disk_space:{gte:40},dph_total:{lte:.45},machine_id:{eq:1}};
    await updateStartupHostExclusions('standard',[1],[]);
    assert.equal(vastModelVolumeMount(value.preferences.at(-1).launch_args).id,77);
    assert.match(value.preferences.at(-1).search_params,/machine_id = 1/);
    assert.match(value.preferences.at(-1).search_params,/machine_id notin \[1\]/);
    assert.equal(value.creates.length,0); assert.equal(value.routed??0,0);
  });
});

test('unknown volume inventory permits temporary-disk selection without buying persistent storage',async()=>{
  await fixture(async value=>{
    delete process.env.VAST_REQUIRE_MODEL_VOLUME;
    recruitment(value,61012);
    const selected=await prepareVastRecruitmentForDemand('standard',1);
    assert.equal(selected.volume,null);assert.equal(selected.temporaryDiskGb,120);
    assert.equal(value.creates.length,0); assert.equal(value.routed??0,0);
  },{owned:null});
});

test('allocation chooses the cheaper model-volume host even when its GPU costs more per hour',async()=>{
  await fixture(async value=>{
    delete process.env.VAST_REQUIRE_MODEL_VOLUME;
    recruitment(value,61013);
    await prepareVastRecruitmentForDemand('standard',1);
    assert.equal(value.creates[0].name,'clipweave_h3_models_standard_m2');
    assert.match(value.preferences.at(-1).search_params,/machine_id = 2/);
    assert.equal(value.events.find(e=>e.event==='recruitment_ranked').details.selected.model_volume_monthly_usd,2);
  },{storageCharges:{1:20,2:2},recruitOffers:[{id:1001,machine_id:1,dph_total:.2,verified:true},
    {id:1002,machine_id:2,dph_total:.4,verified:true}]});
});

const deletedDisk={id:1,machine_id:10,label:'clipweave-minimax-h3:38350:48221',disk_space:80,storage_total_cost:16/744,actual_status:'exited'};
const existingStorage={id:51,machine_id:50,label:'existing-model-volume',disk_space:80,storage_total_cost:15/744,instances:[]};
test('complete live inventory replaces stale storage commitments without buying or deleting anything',async()=>{
 await fixture(async value=>{
  const result=await prepareVastModelVolume('standard',20,false);
  assert.equal(result.status,'preview');assert.equal(result.budget.instance_monthly_usd,0);
  assert.equal(value.state.instances['1'],undefined);
  assert.equal(result.budget.known_monthly_usd,15);
  assert.deepEqual(value.creates,[]);assert.deepEqual(value.instanceWrites,[]);
 },{legacyCaches:[deletedDisk],owned:[existingStorage],charge:4});
});
test('complete live inventory does not depend on per-instance detail records',async()=>{
 for(const instanceDetail of [()=>Response.json({error:'unavailable'},{status:503}),()=>Response.json({instances:null,error:'unknown'})]){
  await fixture(async value=>{
   const result=await prepareVastModelVolume('standard',20,false);
   assert.equal(result.status,'preview');assert.equal(value.state.instances['1'],undefined);
   assert.equal(value.events.some(event=>event.event==='model_instance_deletion_confirmed'),false);
   assert.deepEqual(value.creates,[]);assert.deepEqual(value.instanceWrites,[]);
  },{legacyCaches:[deletedDisk],owned:[existingStorage],charge:4,instanceDetail});
 }
});
test('a still-owned instance keeps its commitment and never needs missing-instance confirmation',async()=>{
 await fixture(async value=>{
  const result=await prepareVastModelVolume('standard',20,false);
  assert.equal(result.status,'budget_exceeded');assert.ok(value.state.instances['1']);
 },{legacyCaches:[deletedDisk],instances:[deletedDisk],owned:[existingStorage],charge:4,budget:33,instanceDetail:()=>{throw Error('Owned instances must not be probed as missing');}});
});

test('temporary-disk workers are deleted after idle instead of being retained as stopped caches',async()=>fixture(async value=>{
 const result=await parkVastModelInstances('standard','clipweave-minimax-h3:38350:');
 assert.deepEqual(result.destroyed,[1]);assert.deepEqual(result.retained,[]);
 assert.equal(value.instanceWrites[0].method,'DELETE');
 assert.equal(value.owned.length,1,'Persistent volumes are left intact');
},{instances:[{...cacheWorker(1),label:'clipweave-minimax-h3:38350:managed-temporary:120:abcd1234',disk_space:120}],owned:[existingStorage]}));

test('per-volume monthly ceiling blocks expensive quotes and uses temporary GPU disk',async()=>{
 for(const charge of [5.01,7,10.67,16]){
  await fixture(async value=>{
   const result=await prepareVastModelVolume('standard',1,true);
   assert.equal(result.status,'budget_exceeded');assert.equal(value.creates.length,0);
   delete process.env.VAST_REQUIRE_MODEL_VOLUME;
   recruitment(value,62000+Math.round(charge*100));
   const selected=await prepareVastRecruitmentForDemand('standard',1);
   assert.equal(selected.volume,null);assert.equal(selected.temporaryDiskGb,120);
   assert.equal(value.creates.length,0);
  },{charge});
 }
});
test('five dollars is eligible but an expensive existing cache is excluded from recruitment',async()=>{
 await fixture(async value=>{
  assert.equal((await prepareVastModelVolume('standard',1,true)).status,'created');
  assert.equal(value.creates.length,1);
 },{charge:5});
 await fixture(async value=>{
  delete process.env.VAST_REQUIRE_MODEL_VOLUME;recruitment(value,64000);
  const selected=await prepareVastRecruitmentForDemand('standard',1);
  assert.equal(selected.volume,null);assert.equal(selected.temporaryDiskGb,120);
  assert.equal(value.creates.length,0);
 },{charge:16,owned:[{id:77,machine_id:1,label:'clipweave_h3_models_standard_m1',status:'created',disk_space:80,storage_total_cost:16/744,instances:[]}]});
});

test('profile maintenance hold prevents idle deletion with terminal jobs and release allows cleanup', async () => {
  await fixture(async value => {
    value.maintenanceUntil = { standard: new Date(Date.now() + 3600_000).toISOString() };
    const held = await parkVastModelInstances('standard', 'clipweave-minimax-h3:38350:');
    assert.deepEqual(held.destroyed, []);
    assert.deepEqual(value.instanceWrites, []);
    assert.equal(value.lease, null, 'A held profile must not even claim the global storage lease');
    value.maintenanceUntil.standard = new Date(0).toISOString();
    const released = await parkVastModelInstances('standard', 'clipweave-minimax-h3:38350:');
    assert.deepEqual(released.destroyed, [1]);
    assert.equal(value.instanceWrites[0].method, 'DELETE');
  }, { instances: [cacheWorker(1)], activeJobs: [] });
});

test('a maintenance hold acquired while cleanup runs vetoes the final provider mutation', async () => {
  await fixture(async value => {
    value.onMaintenanceRead = (profile, current) => {
      if (current.maintenanceReads >= 3)
        current.maintenanceUntil = { [profile]: new Date(Date.now() + 3600_000).toISOString() };
    };
    const held = await parkVastModelInstances('standard', 'clipweave-minimax-h3:38350:');
    assert.deepEqual(held.deferred, [1]);
    assert.deepEqual(held.destroyed, []);
    assert.deepEqual(value.instanceWrites, []);
    assert.ok(value.maintenanceReads >= 3, 'Maintenance is re-read after state persistence and immediately before DELETE');
  }, { instances: [cacheWorker(1)] });
});

test('maintenance lookup failures, missing rows and invalid leases fail closed', async () => {
  for (const options of [{ maintenanceError: true }, { maintenanceMissing: 'standard' },
    { maintenanceUntil: { standard: 'invalid-time' } }]) {
    await fixture(async value => {
      const result = await parkVastModelInstances('standard', 'clipweave-minimax-h3:38350:');
      assert.equal(result.unavailable, true);
      assert.deepEqual(value.instanceWrites, []);
    }, { instances: [cacheWorker(1)], ...options });
  }
});

test('holding Standard does not prevent normal cleanup of Enhanced', async () => {
  await fixture(async value => {
    value.maintenanceUntil = { standard: new Date(Date.now() + 3600_000).toISOString() };
    await parkVastModelInstances('standard', 'clipweave-minimax-h3:38350:');
    const enhanced = await parkVastModelInstances('enhanced', 'clipweave-minimax-h3-bf16:38351:');
    assert.deepEqual(enhanced.destroyed, [2]);
    assert.deepEqual(value.instanceWrites.map(write => write.id), [2]);
    assert.ok(value.instances.some(worker => worker.id === 1));
  }, { instances: [cacheWorker(1), cacheWorker(2, 16, { label: 'clipweave-minimax-h3-bf16:38351:44' })] });
});

test('profile maintenance also protects retained STOP and native endpoint parking/removal', async () => {
  await fixture(async value => {
    value.maintenanceUntil = { standard: new Date(Date.now() + 3600_000).toISOString() };
    await parkVastModelInstances('standard', 'clipweave-minimax-h3:38350:');
    assert.deepEqual(value.instanceWrites, []);
    recruitment(value, 61006);
    process.env.VAST_STANDBY_MODE = 'disabled';
    delete process.env.VAST_BF16_ENDPOINT_ID;
    const result = await parkVastWorkers();
    assert.equal(result.unavailable, true);
    assert.deepEqual(value.capacityWrites ?? [], []);
    assert.equal(await removeVastStandby(1), 'protected');
    assert.deepEqual(value.instanceWrites, []);
  }, { instances: [cacheWorker(1)], legacyCaches: [cacheWorker(1)] });
});

// 12 GB worker software (runtime) volumes, behind VAST_RUNTIME_VOLUMES_ENABLED.
const legacyVolume = (machine, monthly) => ({ id: 900 + machine, machine_id: machine, label: `clipweave_h3_models_standard_m${machine}`,
  disk_space: 80, storage_total_cost: monthly / 744, status: 'created', instances: [] });

test('runtime volumes stay off until the switch is set', async () => {
  await fixture(async value => {
    assert.equal((await prepareVastModelVolume('standard', 1, true, 'runtime')).status, 'disabled');
    assert.equal(value.creates.length, 0);
  });
});

test('a 12 GB runtime volume is bought once per machine and shared by both profiles', async () => {
  await fixture(async value => {
    process.env.VAST_RUNTIME_VOLUMES_ENABLED = 'true';
    process.env.VAST_RUNTIME_VOLUMES_MAX = '5';
    const created = await prepareVastModelVolume('standard', 1, true, 'runtime');
    assert.equal(created.status, 'created');
    assert.equal(created.volume.kind, 'runtime');
    assert.deepEqual(value.creates.map(body => [body.name, body.size]), [['clipweave_runtime_m1', 12]]);
    assert.equal((await prepareVastModelVolume('enhanced', 1, true, 'runtime')).status, 'reused');
    assert.equal(value.creates.length, 1);
  }, { charge: 2.48 });
});

test('runtime volumes enforce $3 each exactly, one cent over is refused', async () => {
  await fixture(async value => {
    process.env.VAST_RUNTIME_VOLUMES_ENABLED = 'true';
    process.env.VAST_RUNTIME_VOLUMES_MAX = '5';
    assert.equal((await prepareVastModelVolume('standard', 1, true, 'runtime')).status, 'created');
    assert.equal((await prepareVastModelVolume('standard', 2, true, 'runtime')).status, 'budget_exceeded');
    assert.equal(value.creates.length, 1);
  }, { storageCharges: { 1: 3, 2: 3.01 } });
});

test('runtime volumes share the $35 account total with existing model volumes', async () => {
  await fixture(async value => {
    process.env.VAST_RUNTIME_VOLUMES_ENABLED = 'true';
    assert.equal((await prepareVastModelVolume('standard', 1, true, 'runtime')).status, 'budget_exceeded');
    assert.equal(value.creates.length, 0);
  }, { charge: 2.48, owned: [legacyVolume(9, 32.53)] });
  await fixture(async value => {
    process.env.VAST_RUNTIME_VOLUMES_ENABLED = 'true';
    assert.equal((await prepareVastModelVolume('standard', 1, true, 'runtime')).status, 'created');
    assert.equal(value.creates.length, 1);
  }, { charge: 2.48, owned: [legacyVolume(9, 32.52)] });
});

test('a machine with a legacy full-model volume never gets a runtime volume too', async () => {
  await fixture(async value => {
    process.env.VAST_RUNTIME_VOLUMES_ENABLED = 'true';
    assert.equal((await prepareVastModelVolume('standard', 9, true, 'runtime')).status, 'busy');
    assert.equal(value.creates.length, 0);
  }, { charge: 2.48, owned: [legacyVolume(9, 4)] });
});

test('the rollout limit allows one software volume by default and counts pending purchases', async () => {
  await fixture(async value => {
    process.env.VAST_RUNTIME_VOLUMES_ENABLED = 'true';
    delete process.env.VAST_RUNTIME_VOLUMES_MAX;
    assert.equal((await prepareVastModelVolume('standard', 1, true, 'runtime')).status, 'created');
    assert.equal((await prepareVastModelVolume('standard', 2, true, 'runtime')).status, 'limit_reached');
    assert.equal((await prepareVastModelVolume('enhanced', 1, true, 'runtime')).status, 'reused', 'the trial volume stays usable');
    assert.equal(value.creates.length, 1);
  }, { charge: 2.48 });
  await fixture(async value => {
    process.env.VAST_RUNTIME_VOLUMES_ENABLED = 'true';
    value.state.reservations.clipweave_runtime_m3 = { profile: 'standard', machineId: 3, label: 'clipweave_runtime_m3', sizeGb: 12,
      hourlyUsd: 2.48 / 744, requestedAt: Date.now(), requestMayHaveStarted: true, kind: 'runtime' };
    assert.equal((await prepareVastModelVolume('standard', 1, true, 'runtime')).status, 'limit_reached');
    assert.equal(value.creates.length, 0);
  }, { charge: 2.48 });
});
