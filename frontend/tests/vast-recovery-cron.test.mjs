import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

async function loadRoute(dependencies) {
  const key = 'vast-recovery-cron-test';
  globalThis[key] = dependencies;
  let code = ts.transpileModule(await readFile(new URL('../src/app/api/cron/vast-cleanup/route.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  code = code.replace(/import\s+(\{[^;]+?\})\s+from\s+["']([^"']+)["'];/g, (_statement, bindings, specifier) => {
    assert.ok(Object.hasOwn(dependencies, specifier), `unmocked dependency ${specifier}`);
    return `const ${bindings.replace(/\bas\b/g, ':')} = globalThis[${JSON.stringify(key)}][${JSON.stringify(specifier)}];`;
  });
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

test('cron isolates individual supervision failures, recovers first and bounds backlog dispatch and renewal', async () => {
  const trace = [], queries = [], renewals = [], deferred = [];
  const started = Array.from({ length: 30 }, (_, index) => ({ id: `started-${index}`, status: 'running', runpod_job_id: `vast:direct:${index}` }));
  const abandoned = Array.from({ length: 30 }, (_, index) => ({ id: `abandoned-${index}` }));
  const waiting = Array.from({ length: 30 }, (_, index) => ({ id: `waiting-${index}`, owner_id: `owner-${index}` }));
  let supervising = 0, maxSupervising = 0;
  const admin = {
    from(table) {
      const query = { table, filters: [], limit: null, order: null, selected: '' };
      const q = {
        select(fields) { query.selected = fields; return q; },
        is(k,value) { query.filters.push(['is',k,value]); return q; },
        eq(k, value) { query.filters.push(['eq', k, value]); return q; },
        in(k, value) { query.filters.push(['in', k, value]); return q; },
        like(k, value) { query.filters.push(['like', k, value]); return q; },
        not(k, op, value) { query.filters.push(['not', k, op, value]); return q; },
        lt(k, value) { query.filters.push(['lt', k, value]); return q; },
        gte(k, value) { query.filters.push(['gte', k, value]); return q; },
        order(field, options) { query.order = [field, options]; return q; },
        limit(count) { query.limit = count; return q; },
        then(resolve, reject) {
          queries.push(query);
          let data = [];
          if (table === 'comfyTR_render_jobs') {
            if (query.selected.includes('worker_metadata')) { trace.push('query:started'); data = started; }
            else if (query.filters.some(([op, field]) => op === 'lt' && field === 'created_at')) { trace.push('query:abandoned'); data = abandoned; }
            else if (query.selected.includes('owner_id')) { trace.push('query:waiting'); data = waiting; }
            else data = [{ id: 'still-active-user' }];
          }
          return Promise.resolve({ data: data.slice(0, query.limit ?? data.length), error: null }).then(resolve, reject);
        },
      };
      return q;
    },
  };
  const dependencies = {
    '@/lib/server/gpu-rentals': { maintainGpuRentals:async()=>trace.push('rentals'),resumeFundedStories:async()=>trace.push('funding') },
    '@/lib/server/admin': { adminClient: () => admin },
    '@/lib/server/vast-render': {
      isRenderProfileConfigured: () => true,
      parkVastWorkers: async () => { throw new Error('Other users are active; parking would be unsafe'); },
    },
    '@/lib/server/vast-startup-watchdog': { checkVastStartup: async profile => trace.push(`startup:${profile}`) },
    '@/lib/server/vast-voice': { parkVastVoiceWorkers: async () => { throw new Error('Voice parking must not run'); } },
    '@/lib/server/internal-render': { internalRenderHeaders: owner => ({ 'X-Test-Owner': owner }) },
    '@/lib/server/vast-dispatch': {
      failStalledVastJob: async job => {
        supervising++; maxSupervising = Math.max(maxSupervising, supervising);
        trace.push(`supervise:${job.id}`);
        try { await Promise.resolve(); if (job.id === 'started-1') throw new Error('Synthetic individual job failure'); }
        finally { supervising--; }
      },
      dispatchVastJob: async id => { trace.push(`dispatch:${id}`); },
    },
    '@/lib/vast-idle-policy': { VAST_RENDER_IDLE_MS: 15 * 60_000 },
    '@/lib/server/vast-worker-recovery': {
      recoverVastWorkers: async profile => { trace.push(`recover:${profile}`); await Promise.resolve(); trace.push(`recovered:${profile}`); },
    },
  };
  const oldFetch = globalThis.fetch, oldError = console.error;
  globalThis.fetch = async (url, options) => {
    assert.equal(new URL(url).pathname, '/api/renders/dispatch');
    assert.ok(options.signal instanceof AbortSignal);
    renewals.push(JSON.parse(options.body));
    trace.push(`renew:${renewals.at(-1).jobId}`);
    return Response.json({ status: 'dispatching' });
  };
  console.error = (...args) => deferred.push(args);
  try {
    const route = await loadRoute(dependencies);
    const response = await route.GET();
    assert.equal(response.status, 200);
    assert.equal((await response.json()).status, 'busy');
    assert.equal(trace.filter(item => item.startsWith('supervise:')).length, 10);
    assert.equal(maxSupervising, 3, 'bounded parallel supervision does not launch the entire backlog');
    assert.ok(deferred.some(args => args.includes('started-1')), 'one failed supervision must be recorded');
    for (const profile of ['standard', 'enhanced']) {
      const completedRecovery = trace.indexOf(`recovered:${profile}`);
      assert.ok(completedRecovery > trace.indexOf('supervise:started-9'));
      assert.ok(completedRecovery < trace.indexOf('query:abandoned'), 'recovery must precede backlog database work');
      assert.ok(completedRecovery < trace.indexOf('dispatch:abandoned-0'));
    }
    assert.equal(trace.filter(item => item.startsWith('dispatch:')).length, 3);
    assert.equal(renewals.length, 10);
    assert.deepEqual(renewals.map(({ jobId }) => jobId), waiting.slice(0, 10).map(({ id }) => id));
    const startedQuery = queries.find(query => query.selected.includes('worker_metadata'));
    assert.equal(startedQuery.limit, 10);
    assert.deepEqual(startedQuery.filters.filter(([op]) => op === 'not'), [
      ['not', 'runpod_job_id', 'like', 'vast:waiting:%'], ['not', 'runpod_job_id', 'like', 'vast:dispatching:%'],
    ]);
    assert.equal(queries.find(query => query.filters.some(([op]) => op === 'lt')).limit, 3);
    assert.equal(queries.find(query => query.selected.includes('owner_id')).limit, 10);
    assert.ok(queries.every(query => Number.isInteger(query.limit) && query.limit <= 10));
  } finally {
    globalThis.fetch = oldFetch; console.error = oldError;
    delete globalThis['vast-recovery-cron-test'];
  }
});
