import test from 'node:test';
import assert from 'node:assert/strict';
import { loadVastHostHistory } from '../src/lib/server/vast-host-history.ts';

const now = Date.parse('2026-10-25T14:00:00Z');
const oldSuccess = (id, machine = 1) => ({ id, status: 'completed', render_profile: 'standard',
  completed_at: new Date(now - 365 * 86_400_000).toISOString(),
  worker_metadata: { vast_worker: { machine_id: machine, instance_id: machine * 10 } } });
const oldEvent = id => ({ id, event: 'passive_availability', instance_id: 10,
  occurred_at: new Date(now - 365 * 86_400_000).toISOString(), details: { identity: { machineId: 1 } } });

async function withHistoryFetch(fetch, run) {
  const keys = ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_KEY', 'SUPABASE_SERVICE_ROLE_KEY'];
  const saved = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: 'https://history-test.supabase.co',
    SUPABASE_SERVICE_KEY: 'test', SUPABASE_SERVICE_ROLE_KEY: 'test' });
  globalThis.fetch = fetch;
  try { await run(); }
  finally {
    globalThis.fetch = originalFetch;
    for (const key of keys) if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
  }
}

test('lifetime history pages past 200 jobs and 500 events without date cutoffs', async () => {
  const firstJobs = Array.from({ length: 200 }, (_, i) => oldSuccess(`job-${String(i).padStart(4, '0')}`));
  const firstEvents = Array.from({ length: 500 }, (_, i) => oldEvent(`event-${String(i).padStart(4, '0')}`));
  const requests = [];
  await withHistoryFetch(async url => {
    const u = new URL(url);
    if (u.pathname.endsWith('/comfyTR_vast_worker_recovery')) return Response.json([]);
    requests.push(u);
    if (u.pathname.endsWith('/comfyTR_render_jobs')) return Response.json(u.searchParams.has('id') ?
      [oldSuccess('job-0200', 2)] : firstJobs);
    return Response.json(u.searchParams.has('id') ? [{ id: 'event-0500', event: 'startup_failure_detected',
      instance_id: 20, occurred_at: new Date(now - 180 * 86_400_000).toISOString(),
      details: { machine_id: 2, reason: 'disk_full' } }] : firstEvents);
  }, async () => {
    const result = await loadVastHostHistory('standard', now);
    assert.equal(result.available, true);
    assert.equal(result.history.get(1).completedRenders, 200);
    assert.equal(result.history.get(2).completedRenders, 1);
    assert.equal(result.history.get(2).startupFailures, 1);
    assert.equal(requests.length, 4);
    for (const u of requests) {
      assert.equal(u.searchParams.get('order'), 'id.asc');
      assert.equal(u.searchParams.has('created_at'), false);
      assert.equal(u.searchParams.has('completed_at'), false);
      assert.equal(u.searchParams.has('occurred_at'), false);
    }
    const jobRequests = requests.filter(u => u.pathname.endsWith('/comfyTR_render_jobs'));
    assert.equal(jobRequests[0].searchParams.get('limit'), '200');
    assert.equal(jobRequests[1].searchParams.get('id'), 'gt.job-0199');
    assert.equal(jobRequests[0].searchParams.get('render_profile'), 'eq.standard');
    const eventRequests = requests.filter(u => u.pathname.endsWith('/comfyTR_vast_worker_events'));
    assert.equal(eventRequests[0].searchParams.get('limit'), '500');
    assert.equal(eventRequests[1].searchParams.get('id'), 'gt.event-0499');
    assert.equal(eventRequests[0].searchParams.get('profile'), 'eq.standard');
  });
});

test('a later-page error cannot present partial lifetime history as complete', async () => {
  await withHistoryFetch(async url => {
    const u = new URL(url);
    if (!u.pathname.endsWith('/comfyTR_render_jobs')) return Response.json([]);
    return u.searchParams.has('id') ? Response.json({ message: 'Unavailable' }, { status: 400 }) :
      Response.json(Array.from({ length: 200 }, (_, i) => oldSuccess(`job-${i}`)));
  }, async () => {
    const result = await loadVastHostHistory('standard', now);
    assert.equal(result.available, false);
    assert.equal(result.history.size, 0);
  });
});

test('a non-advancing page aborts safely instead of looping or counting duplicates', async () => {
  const jobs = Array.from({ length: 200 }, (_, i) => oldSuccess(`job-${i}`));
  let jobReads = 0;
  await withHistoryFetch(async url => {
    if (!new URL(url).pathname.endsWith('/comfyTR_render_jobs')) return Response.json([]);
    jobReads++; return Response.json(jobs);
  }, async () => {
    const result = await loadVastHostHistory('standard', now);
    assert.equal(result.available, false);
    assert.equal(result.history.size, 0);
    assert.equal(jobReads, 2);
  });
});

test('recent host faults from worker recovery rank a machine last until it completes a render', async () => {
  const recent = new Date(now - 60 * 60_000).toISOString();
  let recoveryQuery;
  await withHistoryFetch(async url => {
    const u = new URL(url);
    if (u.pathname.endsWith('/comfyTR_vast_worker_recovery')) {
      recoveryQuery = u;
      return Response.json([
        { instance_id: 70, machine_id: 7, requested_at: recent, reason: 'heartbeat_lost' },
        { instance_id: 71, machine_id: 7, requested_at: recent, reason: 'idle_worker_unresponsive' },
        { instance_id: 80, machine_id: 8, requested_at: new Date(now - 8 * 86_400_000).toISOString(), reason: 'failed' },
      ]);
    }
    if (u.pathname.endsWith('/comfyTR_render_jobs')) return Response.json([{ ...oldSuccess('job-1', 7), completed_at: new Date(now - 2 * 3600_000).toISOString() }]);
    return Response.json([]);
  }, async () => {
    const result = await loadVastHostHistory('standard', now);
    const seven = result.history.get(7);
    assert.equal(seven.startupFailures, 2);
    assert.ok(seven.lastStartupFailureAt > seven.lastSuccessAt, 'a fault after the last success stays unresolved');
    assert.equal(result.history.get(8), undefined, 'faults older than a week no longer count');
    assert.match(recoveryQuery.searchParams.get('reason'), /heartbeat_lost/);
    assert.doesNotMatch(recoveryQuery.searchParams.get('reason'), /owner_requested/);
  });
});
