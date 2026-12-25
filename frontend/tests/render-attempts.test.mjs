import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { createRenderDeliveryToken, verifyRenderDeliveryToken, matchesRenderAttempt } from '../src/lib/server/render-delivery.ts';
import { RENDER_STAGES } from '../src/lib/render-progress.ts';

const require = createRequire(import.meta.url);
const jobId = '10000000-0000-4000-8000-000000000001';
const owner = '20000000-0000-4000-8000-000000000002';
const project = '30000000-0000-4000-8000-000000000003';
const clip = '40000000-0000-4000-8000-000000000004';
const attempt = '50000000-0000-4000-8000-000000000005';
const oldAttempt = '60000000-0000-4000-8000-000000000006';
const path = `r2:${owner}/${project}/${clip}/synthetic.mp4`;
let sequence = 0;

// Test actual route control flow while replacing all network, storage, narration
// and story side effects. A stale callback must stop before any of those effects.
async function load(file, dependencies) {
  const key = `render-attempt-test-${sequence++}`;
  globalThis[key] = dependencies;
  let source = ts.transpileModule(await readFile(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  source = source.replace(/import ["']server-only["'];\s*/g, '').replace(
    /import\s+(\{[^;]+?\})\s+from\s+["']([^"']+)["'];/g,
    (statement, bindings, specifier) => {
      if (Object.hasOwn(dependencies, specifier))
        return `const ${bindings.replace(/\bas\b/g, ':')} = globalThis[${JSON.stringify(key)}][${JSON.stringify(specifier)}];`;
      if (specifier === 'zod') return `import ${bindings} from ${JSON.stringify(pathToFileURL(require.resolve('zod')).href)};`;
      // Pure helper with no side effects: test the real error classification.
      if (specifier === '@/lib/server/callback-errors') return `import ${bindings} from ${JSON.stringify(new URL('../src/lib/server/callback-errors.ts',import.meta.url).href)};`;
      if (['@/lib/request-origin','../request-origin.ts'].includes(specifier)) return `import ${bindings} from ${JSON.stringify(new URL('../src/lib/request-origin.ts',import.meta.url).href)};`;
    if (specifier.startsWith('node:')) return statement;
      throw new Error(`Unmocked route dependency ${specifier}`);
    },
  );
  return import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}#${key}`);
}

async function fixture(run, overrides = {}) {
  const previous = { ...process.env };
  Object.assign(process.env, { SUPABASE_SERVICE_KEY: 'attempt-test-secret', NEXT_PUBLIC_SUPABASE_URL: 'https://attempt.test' });
  const state = {
    row: { id: jobId, owner_id: owner, project_id: project, clip_id: clip, status: 'running',
      attempt_id: attempt, runpod_job_id: `vast:direct:${jobId}`, created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(), progress: null, worker_metadata: { vast_rate_cents_per_hour: 30, cold_boot_ms: 0 } },
    effects: [], queries: [], rpc: [], ...overrides,
  };
  const db = {
    from(table) {
      let patch, isInsert = false;
      const filters = [];
      const q = {
        select() { return q; }, eq(k, v) { filters.push([k, v]); return q; },
        is(k, v) { filters.push([k, v]); return q; }, in(k, values) { filters.push([k, values]); return q; },
        update(value) { patch = value; return q; }, insert(value) { patch = value; isInsert = true; return q; },
        maybeSingle() { return done(true); }, single() { return done(true); },
        then(resolve, reject) { return done(false).then(resolve, reject); },
      };
      async function done(single) {
        state.queries.push({ table, filters: structuredClone(filters), patch });
        const matches = filters.every(([k, value]) => Array.isArray(value) ? value.includes(state.row[k]) : (state.row[k] ?? null) === value);
        if (patch && (matches || isInsert)) { state.effects.push(['mutation', table]); Object.assign(state.row, patch); }
        return { data: matches ? (single ? structuredClone(state.row) : [{ id: state.row.id }]) : (single ? null : []), error: null };
      }
      return q;
    },
    async rpc(name, args) {
      state.rpc.push({ name, args });
      if (state.rpcError) return { data: null, error: state.rpcError };
      if (name.includes('complete')) state.row.status = 'completed';
      if (name.includes('fail')) state.row.status = 'failed';
      return { data: true, error: null };
    },
  };
  const dependencies = {
    '@/lib/server/admin': { adminClient: () => db },'./debug-log.ts':{debugLog(){},logRouteCall:(_s,_e,request,handler)=>handler(request)},'@/lib/server/debug-log':{debugLog(){},logRouteCall:(_s,_e,request,handler)=>handler(request)},
    '@supabase/supabase-js': { createClient: () => db },
    '@/lib/server/render-delivery': { createRenderDeliveryToken, verifyRenderDeliveryToken, matchesRenderAttempt },
    '@/lib/render-progress': { RENDER_STAGES },
    '@/lib/server/subtitles': { applyDefaultSubtitles: async () => state.effects.push(['subtitles']) },
    '@/lib/server/video-storage': {
      isR2Video: value => value.startsWith('r2:'), videoObjectKey: value => value.slice(3),
      videoSize: async () => { state.effects.push(['storage']); return 100; },
      downloadVideo: async () => new Uint8Array(100),
    },
    // Delivered files are treated as valid video here; tests/mp4-inspect.test.mjs covers inspection.
    '@/lib/mp4-inspect': { inspectMp4: () => ({ videoSeconds: 10, videoFrames: 240, audioTracks: 1 }), renderVideoProblem: () => state.videoProblem ?? null },
    '@/lib/server/generation-usage': { recordUsage: async () => state.effects.push(['usage']) },
    '@/lib/server/video-cleanup': { cleanupAfterVideoChange: async () => state.effects.push(['cleanup']) },
    '@/lib/server/story-runner': { driveStoryRun: async () => state.effects.push(['story']) },
    '@/lib/server/apply-narration': { applyClipNarration: async () => state.effects.push(['narration']) },
    '@/lib/server/dialogue-jobs': { enqueueDialogue: async () => undefined },
    '@/lib/server/vast-pricing': { calculateVastCharge: () => ({ chargeCents: 1, gpuCents: 1, billableMs: 1000 }) },
    '@/lib/server/waitlist-pricing': { vastProfitCentsForOwner: async () => 0 },
    'next/server': { after: () => undefined },
  };
  try {
    const routes = {};
    for (const route of ['progress', 'complete', 'fail'])
      routes[route] = await load(`../src/app/api/renders/${route}/route.ts`, dependencies);
    const body = (route, attemptId = attempt, signedAttempt = attemptId) => ({
      jobId, path, ...createRenderDeliveryToken(jobId, path, signedAttempt),
      ...(attemptId ? { attempt_id: attemptId } : {}),
      ...(route === 'progress' ? { stage: 'sampling', step: 1, total: 8 }
        : route === 'complete' ? { bytes: 100, filename: 'synthetic.mp4', executionMs: 1000 } : { error: 'Synthetic stalled attempt' }),
    });
    const post = (route, data) => routes[route].POST(new Request(`https://clipweave.test/api/renders/${route}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    }));
    await run({ state, body, post });
  } finally {
    for (const name of Object.keys(process.env)) if (!Object.hasOwn(previous, name)) delete process.env[name];
    Object.assign(process.env, previous);
  }
}

test('delivery signatures bind the job, path, expiry and exact attempt; legacy signatures remain valid', async () => {
  await fixture(async () => {
    const signed = createRenderDeliveryToken(jobId, path, attempt);
    assert.equal(verifyRenderDeliveryToken(jobId, path, signed.expiresAt, signed.token, attempt), true);
    assert.equal(verifyRenderDeliveryToken(jobId, path, signed.expiresAt, signed.token, oldAttempt), false);
    assert.equal(verifyRenderDeliveryToken(jobId, path, signed.expiresAt, signed.token), false);
    assert.equal(verifyRenderDeliveryToken(owner, path, signed.expiresAt, signed.token, attempt), false);
    assert.equal(verifyRenderDeliveryToken(jobId, path + '.changed', signed.expiresAt, signed.token, attempt), false);
    assert.equal(verifyRenderDeliveryToken(jobId, path, signed.expiresAt + 1, signed.token, attempt), false);
    assert.equal(verifyRenderDeliveryToken(jobId, path, signed.expiresAt, '0', attempt), false);
    const legacy = createRenderDeliveryToken(jobId, path);
    assert.equal(verifyRenderDeliveryToken(jobId, path, legacy.expiresAt, legacy.token), true);
    assert.equal(verifyRenderDeliveryToken(jobId, path, legacy.expiresAt, legacy.token, attempt), false);
    assert.equal(verifyRenderDeliveryToken(jobId, path, Date.now() - 1, legacy.token), false);
  });
});

test('attempt matching cannot downgrade a fenced job to a legacy callback', () => {
  assert.equal(matchesRenderAttempt({ attempt_id: attempt }, attempt), true);
  for (const supplied of [undefined, '', oldAttempt]) assert.equal(matchesRenderAttempt({ attempt_id: attempt }, supplied), false);
  assert.equal(matchesRenderAttempt({ attempt_id: null }), true);
  assert.equal(matchesRenderAttempt({}), true);
  assert.equal(matchesRenderAttempt({}, attempt), false);
});

test('old and missing attempts are rejected before progress, storage, metadata, settlement or story effects', async () => {
  await fixture(async ({ state, body, post }) => {
    for (const route of ['progress', 'complete', 'fail']) {
      for (const supplied of [oldAttempt, undefined]) {
        const data = supplied === undefined ? body(route, undefined, undefined) : body(route, supplied);
        if (supplied === undefined) {
          delete data.attempt_id;
          Object.assign(data, createRenderDeliveryToken(jobId, path));
        }
        if (route === 'complete') data.subtitles = { status: 'ready', words: [] };
        const response = await post(route, data);
        assert.equal(response.status, 409, `${route}: ${supplied ?? 'missing'} must not affect the current attempt`);
        assert.equal(state.effects.length, 0);
        assert.equal(state.rpc.length, 0);
      }
    }
  });
});

test('an invalid attempt signature cannot reach database mutations', async () => {
  await fixture(async ({ state, body, post }) => {
    for (const route of ['progress', 'complete', 'fail']) {
      assert.equal((await post(route, body(route, attempt, oldAttempt))).status, 401);
      assert.equal(state.effects.length, 0);
      assert.equal(state.rpc.length, 0);
    }
  });
});

test('duplicate completion cannot settle the same attempt twice, and stale failure cannot undo completion', async () => {
  await fixture(async ({ state, body, post }) => {
    assert.equal((await post('complete', body('complete'))).status, 200);
    assert.equal(state.row.status, 'completed');
    assert.equal((await post('complete', body('complete'))).status, 200);
    assert.equal((await post('fail', body('fail'))).status, 200);
    assert.equal(state.rpc.filter(call => call.name.includes('complete')).length, 1);
    assert.equal(state.rpc[0].args.expected_attempt, attempt);
    assert.equal(state.rpc.filter(call => call.name.includes('fail')).length, 0);
    assert.equal(state.row.status, 'completed');
  });
});

test('current callbacks carry the exact attempt fence into transactional database operations', async () => {
  for (const route of ['progress', 'complete', 'fail']) await fixture(async ({ state, body, post }) => {
    assert.equal((await post(route, body(route))).status, 200);
    assert.equal(state.rpc.length, 1);
    assert.equal(state.rpc[0].args.job_uuid, jobId);
    assert.equal(state.rpc[0].args.expected_attempt, attempt);
    assert.match(state.rpc[0].name, /vast_attempt/);
  });
});

test('a transaction rejecting an attempt changed after callback precheck cannot publish or settle it', async () => {
  for (const route of ['progress', 'complete', 'fail']) await fixture(async ({ state, body, post }) => {
    // The database wrapper, not the earlier HTTP read, owns the final fence.
    state.rpcError = { message: 'STALE_RENDER_ATTEMPT', code: '40001' };
    const response = await post(route, body(route));
    assert.ok(response.status >= 400 && response.status < 500);
    assert.equal(state.row.status, 'running');
    assert.equal(state.effects.some(([name]) => name !== 'storage'), false);
  });
});

test('a transient database failure while publishing asks the worker to retry the same upload', async () => {
  for (const route of ['complete', 'fail']) await fixture(async ({ state, body, post }) => {
    // supabase-js returns this as a plain object, not an Error.
    state.rpcError = { message: 'canceling statement due to statement timeout', code: '57014' };
    const response = await post(route, body(route));
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /statement timeout/);
    assert.equal(state.row.status, 'running');
  });
});

test('legacy callbacks remain accepted only for jobs with no attempt fence', async () => {
  await fixture(async ({ state, body, post }) => {
    state.row.attempt_id = null;
    const progress = body('progress'); delete progress.attempt_id;
    Object.assign(progress, createRenderDeliveryToken(jobId, path));
    assert.equal((await post('progress', progress)).status, 200);
    const failure = body('fail'); delete failure.attempt_id;
    Object.assign(failure, createRenderDeliveryToken(jobId, path));
    assert.equal((await post('fail', failure)).status, 200);
    assert.equal(state.row.status, 'failed');
    assert.equal(state.rpc.filter(call => call.name.includes('fail')).length, 1);
    assert.equal(state.rpc.every(call => call.args.expected_attempt === null), true);
  });
});

test('a delivered file with no video fails the render instead of publishing, validating or charging it', async () => {
  await fixture(async ({ state, body, post }) => {
    state.videoProblem = 'The render finished without any video frames.';
    const response = await post('complete', body('complete'));
    assert.equal(response.status, 422);
    assert.equal(state.row.status, 'failed');
    assert.equal(state.rpc.filter(call => call.name.includes('complete')).length, 0);
    const failure = state.rpc.find(call => call.name === 'comfyTR_fail_vast_attempt');
    assert.equal(failure.args.expected_attempt, attempt);
    assert.match(failure.args.failure_message, /without any video frames.*credit has been released/);
    assert.ok(!state.effects.some(([effect]) => ['narration', 'subtitles', 'cleanup'].includes(effect)));
    // A retried completion cannot resurrect the rejected render.
    assert.equal((await post('complete', body('complete'))).status, 409);
  });
});
