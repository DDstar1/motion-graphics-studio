import test from 'node:test';
import assert from 'node:assert/strict';
import { assertVastActivationFunding } from '../src/lib/server/vast-render.ts';
import { safeVastOperationError, vastHttpRequestError, VAST_FUNDING_ERROR, VAST_GPU_FUNDING_ERROR, vastFundingFailureMessage } from '../src/lib/vast-operation-error.ts';

test('confirmed funding rejections become a safe actionable error, not arbitrary 403s', () => {
  const error = vastHttpRequestError('https://console.vast.ai/api/v0/endptjobs/38350/?key=private', 'PUT', 403, null,
    { msg: 'error: insufficient credit 3.923560163996143. A minimum of 5.0 dollars is required to create endpoint group.', api_key: 'private' });
  assert.equal(error.message, VAST_FUNDING_ERROR);
  assert.equal(safeVastOperationError(error).error_code, 'INSUFFICIENT_CREDIT');
  assert.equal(JSON.stringify(safeVastOperationError(error)).includes('private'), false);
  assert.match(error.message, /contact the admin on WhatsApp/);
  for (const body of [{ msg: 'Forbidden' }, { msg: 'Invalid API key private' }]) {
    const other = vastHttpRequestError('https://console.vast.ai/api/v0/endptjobs/38350/', 'PUT', 403, null, body);
    assert.equal(other.message, 'Vast request failed (403).');
    assert.equal(safeVastOperationError(other).error_code, undefined);
  }
});

test('activation funding checks cannot wake, recruit or change a worker', async () => {
  const original = globalThis.fetch, previousKey = process.env.VASTAI_API_KEY;
  process.env.VASTAI_API_KEY = 'test-only';
  let state = 'suspended', credit = 3.92, accountReads = 0, calls = [];
  globalThis.fetch = async (url, options) => {
    assert.equal(options.method, 'GET', 'Funding preflight must never wake a worker or buy storage');
    const path = new URL(url).pathname; calls.push(path);
    if (path.includes('/endptjobs/')) return Response.json({ result: { endpoint_state: state } });
    if (path === '/api/v0/users/current/') { accountReads++; return Response.json({ credit }); }
    throw new Error('Unexpected provider operation');
  };
  try {
    for (state of ['suspended', 'stopped']) {
      await assert.rejects(assertVastActivationFunding('standard'), error => {
        assert.equal(error.message, VAST_FUNDING_ERROR);
        return safeVastOperationError(error).error_code === 'INSUFFICIENT_CREDIT';
      });
    }
    assert.equal(accountReads, 2);
    credit = 5;
    await assertVastActivationFunding('standard');
    state = 'active'; credit = 0; calls = [];
    await assertVastActivationFunding('standard');
    assert.equal(calls.length, 1, 'Active endpoints can use existing paid capacity below $5');
    state = 'suspended'; credit = null;
    await assertVastActivationFunding('standard');
    credit = 'unknown';
    await assertVastActivationFunding('standard');
  } finally {
    globalThis.fetch = original;
    if (previousKey === undefined) delete process.env.VASTAI_API_KEY; else process.env.VASTAI_API_KEY = previousKey;
  }
});

test('dispatch settles an underfunded job through the refund RPC before any wake and does not requeue', async () => {
  const { dispatchVastJob } = await import('../src/lib/server/vast-dispatch.ts');
  const original = globalThis.fetch, previous = { ...process.env };
  Object.assign(process.env, { VAST_REQUIRE_MODEL_VOLUME: 'false', VASTAI_API_KEY: 'test-only', NEXT_PUBLIC_SUPABASE_URL: 'https://database.test',
    SUPABASE_SERVICE_ROLE_KEY: 'test-service-key' });
  // Payload cleanup is best-effort; this fixture must never reach real storage.
  delete process.env.VIDEO_R2_ENDPOINT;
  delete process.env.CLOUDFLARE_S3_API_ENDPOINT;
  const calls = [], failures = [];
  const job = { id: 'funding-test-job', project_id: 'project', clip_id: 'clip', owner_id: 'owner',
    created_at: new Date().toISOString(), render_profile: 'standard', worker_metadata: {} };
  globalThis.fetch = async (url, options = {}) => {
    const request = url instanceof Request ? url : null;
    const target = new URL(request?.url ?? url);
    const method = options.method ?? request?.method ?? 'GET';
    const raw = options.body ?? (request && method !== 'GET' ? await request.text() : null);
    const body = raw ? JSON.parse(raw) : null;
    calls.push({ path: target.pathname, method });
    if (target.pathname === '/rest/v1/comfyTR_render_jobs' && method === 'PATCH') {
      assert.equal(body.runpod_job_id, 'vast:dispatching:funding-test-job', 'Must not requeue a funding failure');
      return Response.json([job]);
    }
    if (target.pathname === '/rest/v1/rpc/comfyTR_shared_gpu_turn') return Response.json({admitted:true,jobs_ahead:0,wait_seconds:0});
    if (target.pathname === '/rest/v1/comfyTR_vast_startup_watchdog') return Response.json(null);
    if (target.pathname.includes('/endptjobs/')) return Response.json({ result: { endpoint_state: 'suspended' } });
    if (target.pathname === '/api/v0/users/current/') return Response.json({ credit: 3.92 });
    if (target.pathname === '/rest/v1/rpc/comfyTR_fail_vast_render') {
      failures.push(body); return Response.json(null);
    }
    throw new Error(`Unexpected operation ${method} ${target.pathname}`);
  };
  try {
    await dispatchVastJob(job.id);
    assert.deepEqual(failures, [{ job_uuid: job.id, failure_message: VAST_FUNDING_ERROR }]);
    assert.equal(calls.some(call => /instances|autojobs|route/.test(call.path)), false);
    assert.equal(calls.filter(call => call.path === '/rest/v1/comfyTR_render_jobs').length, 1);
  } finally {
    globalThis.fetch = original;
    for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
    Object.assign(process.env, previous);
  }
});

test('on-demand funding rejection does not incorrectly claim the native $5 floor', () => {
  const error = vastHttpRequestError('https://console.vast.ai/api/v0/asks/123/', 'PUT', 402, null, { msg: 'Insufficient credit' });
  assert.equal(vastFundingFailureMessage(error), VAST_GPU_FUNDING_ERROR);
  assert.equal(error.message.includes('$5'), false);
});
