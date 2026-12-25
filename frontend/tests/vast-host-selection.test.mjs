import test from 'node:test';
import assert from 'node:assert/strict';
import { routeVastWorker } from '../src/lib/server/vast-render.ts';

test('recruitment uses completed history and startup timing without relaxing price or machine exclusions', async () => {
  const saved = { ...process.env }, originalFetch = globalThis.fetch, originalNow = Date.now;
  Object.assign(process.env, { VAST_REQUIRE_MODEL_VOLUME: "false", VASTAI_API_KEY: 'test', CLIPWEAVE_WORKER_AUTH: 'false',
    NEXT_PUBLIC_SUPABASE_URL: 'https://ranking-test.supabase.co', SUPABASE_SERVICE_KEY: 'test', SUPABASE_SERVICE_ROLE_KEY: 'test' });
  let now = Date.parse('2026-10-25T14:00:00Z'), writes = [], audits = [], jobs = [], events = [], unavailable = false;
  let query = { gpu_ram: { gte: 24000 }, cpu_ram: { gte: 32000 }, disk_space: { gte: 80 },
    dph_total: { lte: .3 }, machine_id: { eq: 999, notin: [99] }, verified: { eq: true } };
  const offers = [{ id: 1, machine_id: 1, verified: true, reliability: .995, dph_total: .2, inet_down_cost: 0 },
    { id: 2, machine_id: 2, verified: true, reliability: .995, dph_total: .29, inet_down_cost: 0 },
    { id: 99, machine_id: 99, verified: true, reliability: 1, dph_total: .1, inet_down_cost: 0 },
    { id: 3, machine_id: 3, verified: true, reliability: 1, dph_total: .31, inet_down_cost: 0 }];
  const success = (machine, seconds) => ({ id: `success-${machine}`, status: 'completed', render_profile: 'standard',
    completed_at: new Date(now - 1_000).toISOString(), worker_metadata: { vast_worker: { machine_id: machine, instance_id: machine * 10 },
      ...(seconds ? { vast_startup_timing: { kind: 'cold_start', source: 'provider_allocation',
        machine_id: machine, instance_id: machine * 10, duration_ms: seconds * 1000,
        started_at_ms: now - seconds * 1000 - 2_000, ready_at_ms: now - 2_000 } } : {}) } });
  Date.now = () => now;
  globalThis.fetch = async (url, options = {}) => {
    const u = new URL(url);
    if (u.hostname === 'ranking-test.supabase.co') {
      if (options.method === 'POST') { audits.push(JSON.parse(options.body)); return Response.json({}); }
      if (unavailable) return Response.json({ message: 'History unavailable' }, { status: 400 });
      if (u.pathname.endsWith('/comfyTR_render_jobs')) {
        assert.equal(u.searchParams.get('status'), 'eq.completed');
        assert.equal(u.searchParams.get('limit'), '200'); return Response.json(jobs);
      }
      assert.equal(u.searchParams.get('limit'), '500'); return Response.json(events);
    }
    if (u.pathname.includes('/instances/')) return Response.json({ instances: [] });
    if (u.pathname === '/api/v0/autojobs/') return Response.json({ results: [{ id: 48221, endpoint_id: 38350, search_query: query }] });
    if (u.pathname === '/api/v0/autojobs/48221/') {
      const body = JSON.parse(options.body); writes.push(body.search_params);
      assert.match(body.search_params, /gpu_ram >= 24/); assert.match(body.search_params, new RegExp(`cpu_ram >= ${Math.max(96000, query.cpu_ram.gte) / 1000}`));
      assert.match(body.search_params, /dph_total <= 0.3/); assert.match(body.search_params, /machine_id notin \[99\]/);
      return Response.json({ success: true });
    }
    if (u.pathname.includes('/bundles/')) {
      const search = JSON.parse(u.searchParams.get('q'));
      assert.equal(search.cpu_ram.gte, Math.max(96000, query.cpu_ram.gte));
      assert.equal(search.machine_id.eq, undefined); assert.deepEqual(search.machine_id.notin, [99]);
      return Response.json({ offers });
    }
    if (u.pathname.includes('/endptjobs/')) return Response.json({ result: { api_key: 'test', max_workers: 1,
      cold_workers: 0, inactivity_timeout: 5400, endpoint_state: 'active' } });
    return Response.json({ request_idx: 1 });
  };
  try {
    jobs = [success(2), success(99), success(3)];
    await routeVastWorker('standard', 0);
    assert.match(writes.at(-1), /machine_id = 2/);
    assert.equal(audits.at(-1).event, 'recruitment_ranked');
    assert.equal(audits.at(-1).details.selected.completed_renders, 1);
    now += 61_000;
    events = [{ event: 'startup_failure_detected', instance_id: 20,
      occurred_at: new Date(now - 500).toISOString(), details: { machine_id: 2, reason: 'disk_full' } }];
    await routeVastWorker('standard', 1); assert.match(writes.at(-1), /machine_id = 1/);
    now += 61_000; events = []; jobs = [success(1, 600), success(2, 120), success(99, 1), success(3, 1)];
    await routeVastWorker('standard', 1); assert.match(writes.at(-1), /machine_id = 2/);
    assert.equal(audits.at(-1).details.selected.cold_start_median_ms, 120_000);
    now += 61_000; unavailable = true;
    await routeVastWorker('standard', 1); assert.match(writes.at(-1), /machine_id = 1/);
    assert.equal(audits.at(-1).details.history_available, false);
    now += 61_000; query.cpu_ram = { gte: 128000 };
    await routeVastWorker('standard', 1);
    assert.match(writes.at(-1), /cpu_ram >= 128/);
  } finally {
    globalThis.fetch = originalFetch; Date.now = originalNow;
    for (const key of ['VASTAI_API_KEY', 'CLIPWEAVE_WORKER_AUTH', 'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_KEY', 'SUPABASE_SERVICE_ROLE_KEY'])
      if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
  }
});
