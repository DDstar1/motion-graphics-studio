import test from 'node:test';
import assert from 'node:assert/strict';
import { refreshVastRecruitmentPreferences, updateStartupHostExclusions } from '../src/lib/server/vast-render.ts';
import { vastModelVolumeLabel, vastModelVolumeMount } from '../src/lib/vast-model-volume-policy.ts';
import { PERSISTENT_VOLUMES } from '../src/lib/vast-model-volume-policy.ts';
// Production has persistent volumes off; these tests cover the volume logic itself.
PERSISTENT_VOLUMES.enabled = true;

test('recruitment pairs equally verified free retained storage with its exact proven machine and safely restores fallback storage', async () => {
  const saved = { ...process.env }, originalFetch = globalThis.fetch, originalNow = Date.now;
  Object.assign(process.env, { VAST_REQUIRE_MODEL_VOLUME: "false", VASTAI_API_KEY: 'test', VAST_MODEL_VOLUMES_ENABLED: 'true', VAST_INT8_ENDPOINT_ID: '38350',
    VAST_INT8_ENDPOINT_NAME: 'clipweave-minimax-h3', NEXT_PUBLIC_SUPABASE_URL: 'https://volume-test.supabase.co',
    SUPABASE_SERVICE_KEY: 'test', SUPABASE_SERVICE_ROLE_KEY: 'test' });
  let now = Date.parse('2026-10-25T17:00:00Z'), workers = [], writes = [], audits = [], quotes = [], volumeFailure = false;
  let volume = { id: 77, machine_id: 2, label: vastModelVolumeLabel('standard', 2), disk_space: 80, storage_total_cost: 2/744, status: 'running', instances: [] };
  let group = { id: 48221, endpoint_id: 38350, launch_args: '--disk 80', search_query: { gpu_ram: { gte: 24000 },
    cpu_ram: { gte: 32000 }, disk_space: { gte: 80 }, dph_total: { lte: .3 }, machine_id: { eq: 999, notin: [99] } } };
  const jobs = [1, 2].map(machine => ({ id: `job-${machine}`, status: 'completed', render_profile: 'standard',
    completed_at: new Date(now - 60_000).toISOString(), worker_metadata: { vast_worker: { instance_id: machine * 10, machine_id: machine } } }));
  Date.now = () => now;
  globalThis.fetch = async (raw, options = {}) => {
    const url = new URL(raw);
    if (url.hostname === 'volume-test.supabase.co') {
      if (options.method === 'POST') { audits.push(JSON.parse(options.body)); return Response.json({}); }
      return Response.json(url.pathname.endsWith('/comfyTR_render_jobs') ? jobs : []);
    }
    if (url.pathname === '/api/v0/volumes') {
      assert.equal(options.method ?? 'GET', 'GET', 'Runtime never allocates or deletes storage');
      assert.equal(url.searchParams.get('owner'), 'me');
      return volumeFailure ? Response.json({}, { status: 503 }) : Response.json({ volumes: [volume] });
    }
    if (url.pathname.includes('/instances/')) return Response.json({ instances: workers });
    if (url.pathname === '/api/v0/autojobs/') return Response.json({ results: [group] });
    if (url.pathname === '/api/v0/autojobs/48221/') {
      const body = JSON.parse(options.body); writes.push(body); group.launch_args = body.launch_args;
      const chosen = /machine_id = (\d+)/.exec(body.search_params);
      group.search_query.machine_id = chosen ? { eq: Number(chosen[1]), notin: [99] } : { notin: [99] };
      group.search_query.verified = body.search_params.includes('verified in') ? { in: [true, false] } :
        { eq: !body.search_params.includes('verified = false') };
      group.search_query.cpu_ram = { gte: Number(/cpu_ram >= (\d+)/.exec(body.search_params)?.[1]) * 1000 };
      group.search_query.disk_space = { gte: Number(/disk_space >= (\d+)/.exec(body.search_params)?.[1]) };
      group.search_query.dph_total = { lte: Number(/dph_total <= ([\d.]+)/.exec(body.search_params)?.[1]) };
      return Response.json({ success: true });
    }
    if (url.pathname.includes('/bundles/')) {
      const query = JSON.parse(url.searchParams.get('q')); quotes.push(query);
      assert.deepEqual(query.machine_id?.notin, [99]);
      assert.equal(query.cpu_ram.gte, 64000);
      assert.equal(query.disk_space.gte, query.allocated_storage, 'Only correctly mounted volume offers may use the smaller container');
      return Response.json({ offers: query.allocated_storage === 40 ? [
        { id: 2, machine_id: 2, verified: true, datacenter: true, dph_total: .29, inet_down_cost: 0 },
        { id: 99, machine_id: 99, verified: true, datacenter: true, dph_total: .01, inet_down_cost: 0 },
      ] : [
        { id: 1, machine_id: 1, verified: true, datacenter: true, dph_total: .3, inet_down_cost: 0 },
        { id: 2, machine_id: 2, verified: true, datacenter: true, dph_total: .31, inet_down_cost: 0 },
      ] });
    }
    throw new Error(`Unexpected provider operation ${options.method ?? 'GET'} ${url.pathname}`);
  };
  const refresh = async () => { now += 61_000; await refreshVastRecruitmentPreferences('standard'); };
  try {
    await refresh();
    assert.match(writes.at(-1).search_params, /machine_id = 2/);
    assert.match(writes.at(-1).search_params, /datacenter = true/, 'render GPUs come from datacenter hosts only');
    assert.deepEqual(vastModelVolumeMount(writes.at(-1).launch_args), { id: 77, diskGb: 40 });
    assert.match(writes.at(-1).search_params, /disk_space >= 40/);
    assert.equal(audits.at(-1).details.model_volume_id, 77);
    assert.equal(audits.at(-1).details.selected.retained_model_volume, true);
    assert.equal(audits.at(-1).details.selected.hourly_usd, .29);
    assert.deepEqual(quotes.at(-1).machine_id.in, [2]);
    const before = writes.length; await refresh();
    assert.equal(writes.length, before, 'Unchanged mount and machine are not rewritten');

    workers = [{ id: 10, machine_id: 1, actual_status: 'running', intended_status: 'running', label: 'clipweave-minimax-h3:38350:48221' }];
    await refresh();
    assert.deepEqual(vastModelVolumeMount(writes.at(-1).launch_args), { id: 77, diskGb: 40 }, 'A separate free volume remains the first overflow preference');
    volume.instances = [10];
    await refresh();
    assert.equal(vastModelVolumeMount(writes.at(-1).launch_args), null);
    assert.equal(writes.at(-1).launch_args, '--disk 80');
    assert.match(writes.at(-1).search_params, /disk_space >= 80/);
    assert.match(writes.at(-1).search_params, /machine_id in \[1,2\]/, "cheapest first, both under the $1 cap");
    assert.equal(workers[0].actual_status, 'running');

    workers = []; volume.instances = [10]; await refresh();
    assert.match(writes.at(-1).search_params, /machine_id = 1/);
    assert.equal(vastModelVolumeMount(writes.at(-1).launch_args), null);

    volume.instances = []; await refresh();
    assert.equal(vastModelVolumeMount(writes.at(-1).launch_args).id, 77);
    volumeFailure = true; await refresh();
    assert.match(writes.at(-1).search_params, /machine_id = 1/);
    assert.equal(vastModelVolumeMount(writes.at(-1).launch_args), null);

    volumeFailure = false; await refresh();
    await updateStartupHostExclusions('standard', [2], []);
    assert.match(writes.at(-1).search_params, /machine_id notin \[99,2\]/);
    assert.equal(vastModelVolumeMount(writes.at(-1).launch_args), null, 'Failed-host removal clears only the future mount');
    assert.equal(writes.at(-1).launch_args, '--disk 80');
    assert.match(writes.at(-1).search_params, /disk_space >= 80/);
  } finally {
    globalThis.fetch = originalFetch; Date.now = originalNow;
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});
