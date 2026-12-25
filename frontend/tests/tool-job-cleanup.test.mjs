import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

// Load the real module with its database and logger boundaries substituted.
async function load(admin, logs) {
  const source = await readFile(new URL('../src/lib/server/tool-job-cleanup.ts', import.meta.url), 'utf8');
  globalThis.__toolCleanupDeps = {
    '@/lib/server/admin': { adminClient: () => admin },
    '@/lib/server/tool-job-log': { toolLog: (event, fields) => logs.push({ event, ...fields }) },
  };
  let code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  code = code.replace(/import ["']server-only["'];\s*/g, '');
  code = code.replace(/import\s+(\{[^;]+?\})\s+from\s+["']([^"']+)["'];/g, (statement, bindings, specifier) => {
    if (!(specifier in globalThis.__toolCleanupDeps)) throw new Error('Unmocked cleanup dependency ' + specifier);
    return `const ${bindings} = globalThis.__toolCleanupDeps[${JSON.stringify(specifier)}];`;
  });
  return import('data:text/javascript;base64,' + Buffer.from(code).toString('base64') + '#' + Math.random());
}

const ago = (seconds) => new Date(Date.now() - seconds * 1000).toISOString();

function fakeAdmin(rows) {
  const updates = [], releases = [];
  const admin = {
    from() {
      const filters = {};
      const chain = {
        select() { return chain; },
        in(column, values) { filters.in = [column, values]; return chain; },
        eq(column, value) { filters[column] = value; return chain; },
        update(values) { chain.values = values; return chain; },
        then(resolve) {
          if (chain.values) {
            const row = rows.find(r => r.id === filters.id && r.status === filters.status);
            if (row) { Object.assign(row, chain.values); updates.push(row.id); }
            return resolve({ data: row ? [{ id: row.id }] : [], error: null });
          }
          return resolve({ data: rows.filter(r => filters.in[1].includes(r.status)
            && (!filters.project_id || r.project_id === filters.project_id)
            && (!filters.id || r.id === filters.id)).map(r => ({ ...r })), error: null });
        },
      };
      return chain;
    },
    async rpc(name, args) { releases.push([name, args.job_uuid]); return { error: null }; },
  };
  return { admin, updates, releases };
}

test('only jobs that can no longer progress are stale', async () => {
  const { staleToolJobReason, TOOL_SUBMIT_STALE_SECONDS, TOOL_BOOT_TIMEOUT_SECONDS } = await load(fakeAdmin([]).admin, []);
  assert.equal(staleToolJobReason({ status: 'submitting', vast_request_id: null, created_at: ago(TOOL_SUBMIT_STALE_SECONDS + 5) }), 'submitting');
  assert.equal(staleToolJobReason({ status: 'submitting', vast_request_id: null, created_at: ago(30) }), null);
  assert.equal(staleToolJobReason({ status: 'queued', vast_request_id: 'vast:booting', created_at: ago(TOOL_BOOT_TIMEOUT_SECONDS + 5) }), 'booting');
  assert.equal(staleToolJobReason({ status: 'queued', vast_request_id: 'vast:booting', created_at: ago(60) }), null);
  // Already on a worker: its callbacks settle it.
  assert.equal(staleToolJobReason({ status: 'queued', vast_request_id: 'vast:worker:1', created_at: ago(99999) }), null);
  assert.equal(staleToolJobReason({ status: 'processing', vast_request_id: null, created_at: ago(99999) }), null);
});

test('stale jobs in the project are failed and released; fresh ones are kept', async () => {
  const rows = [
    { id: 'stuck', project_id: 'p1', owner_id: 'u1', status: 'submitting', vast_request_id: null, created_at: ago(3600) },
    { id: 'fresh', project_id: 'p1', owner_id: 'u1', status: 'submitting', vast_request_id: null, created_at: ago(10) },
    { id: 'other', project_id: 'p2', owner_id: 'u1', status: 'submitting', vast_request_id: null, created_at: ago(3600) },
  ];
  const fake = fakeAdmin(rows), logs = [];
  const { clearStaleToolJobs } = await load(fake.admin, logs);
  assert.deepEqual(await clearStaleToolJobs({ projectId: 'p1' }), ['stuck']);
  assert.equal(rows[0].status, 'failed');
  assert.match(rows[0].error_message, /could not be queued/);
  assert.equal(rows[1].status, 'submitting');
  assert.equal(rows[2].status, 'submitting');
  assert.deepEqual(fake.releases, [['comfyTR_release_tool_job', 'stuck']]);
  assert.equal(logs[0].event, 'stale_job_cleared');
});
