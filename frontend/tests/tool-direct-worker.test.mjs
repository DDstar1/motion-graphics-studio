import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

// Load the real module; only provider, database and logging boundaries are substituted.
async function load() {
  const source = await readFile(new URL('../src/lib/server/tool-direct-worker.ts', import.meta.url), 'utf8');
  globalThis.__toolDirectDeps = {
    '../vast-startup-policy.ts': await import('../src/lib/vast-startup-policy.ts'),
    '../startup-log-fetch.ts': await import('../src/lib/startup-log-fetch.ts'),
    '@/lib/server/admin': { adminClient: () => { throw new Error('database not used by pure helpers'); } },
    '../clipweave-worker-client.ts': { clipweaveWorkerRequest: async () => { throw new Error('network not used'); } },
    './vast-model-volumes.ts': { readVastOwnedInstances: async () => [] },
    './vast-managed-volume-worker.ts': { managedTemplateEnvironment: () => ({}) },
    './tool-job-log.ts': { toolLog: () => {} },
    '../coalesced-read.ts': { coalescedRead: (read) => read },
  };
  let code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  code = code.replace(/import ["']server-only["'];\s*/g, '');
  code = code.replace(/import\s+(\{[^;]+?\})\s+from\s+["']([^"']+)["'];/g, (statement, bindings, specifier) => {
    if (!(specifier in globalThis.__toolDirectDeps)) throw new Error('Unmocked dependency ' + specifier);
    return `const ${bindings} = globalThis.__toolDirectDeps[${JSON.stringify(specifier)}];`;
  });
  return import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
}

const m = await load();
const offer = (over = {}) => ({ id: 1, machine_id: 10, dph_total: 0.2, gpu_ram: 24000, cuda_max_good: 12.8, compute_cap: 860, geolocation: 'California, US', ...over });

test('offer search uses the owner-approved price cap and GPU minimum', () => {
  const q = m.toolOfferQuery();
  assert.equal(m.TOOL_MAX_DOLLARS_PER_HOUR, 0.35);
  assert.deepEqual(q.dph_total, { lte: 0.35 });
  assert.deepEqual(q.gpu_ram, { gte: 16000 });
  assert.deepEqual(q.geolocation, { notin: ['CN'] });
  assert.equal(q.allocated_storage, m.TOOL_DISK_GB);
});

test('the cheapest acceptable offer is chosen; expensive, small, China and failed machines are skipped', () => {
  const offers = [
    offer({ id: 1, machine_id: 1, dph_total: 0.40 }),                          // over the cap
    offer({ id: 2, machine_id: 2, dph_total: 0.10, gpu_ram: 12000 }),          // too little VRAM
    offer({ id: 3, machine_id: 3, dph_total: 0.11, geolocation: 'China, CN' }),// excluded country
    offer({ id: 4, machine_id: 4, dph_total: 0.12 }),                          // failed recently
    offer({ id: 5, machine_id: 5, dph_total: 0.21 }),
    offer({ id: 6, machine_id: 6, dph_total: 0.15, gpu_ram: 16376 }),          // 16 GB card as reported
  ];
  assert.equal(m.chooseToolOffer(offers, new Set([4])).id, 6);
  assert.equal(m.chooseToolOffer([offer({ dph_total: 0.4 })], new Set()), undefined);
});

test('sweep keeps working and booting workers, destroys idle, stopped, failed and stuck ones', () => {
  const now = Date.now(), running = { actual_status: 'running', start_date: (now - 5 * 60_000) / 1000 };
  assert.equal(m.toolWorkerSweepAction(running, { ready: true, busy: true, idle_seconds: 0 }, now), 'keep');
  assert.equal(m.toolWorkerSweepAction(running, { ready: true, busy: false, idle_seconds: 120 }, now), 'keep');
  assert.equal(m.toolWorkerSweepAction(running, { ready: true, busy: false, idle_seconds: 601 }, now), 'destroy_idle');
  assert.equal(m.toolWorkerSweepAction(running, { ready: false, startup_failed: true }, now), 'destroy_startup_failed');
  assert.equal(m.toolWorkerSweepAction({ actual_status: 'exited' }, null, now), 'destroy_stopped');
  assert.equal(m.toolWorkerSweepAction({ actual_status: 'running', intended_status: 'stopped' }, null, now), 'destroy_stopped');
  // Still pulling the image / downloading models: kept until the boot limit.
  assert.equal(m.toolWorkerSweepAction({ actual_status: 'loading', start_date: (now - 20 * 60_000) / 1000 }, null, now), 'keep');
  assert.equal(m.toolWorkerSweepAction({ actual_status: 'loading', start_date: null }, null, now), 'keep');
  assert.equal(m.toolWorkerSweepAction({ actual_status: 'running', start_date: (now - 50 * 60_000) / 1000 }, null, now), 'destroy_boot_timeout');
});

test('the startup command runs the tool image in direct mode, not the render-only /vast-start.sh', () => {
  assert.match(m.TOOL_DIRECT_ONSTART, /CLIPWEAVE_TOOL_DIRECT=1/);
  assert.match(m.TOOL_DIRECT_ONSTART, /exec python3 -u \/app\/unified\/vast_handler\.py/);
  assert.doesNotMatch(m.TOOL_DIRECT_ONSTART, /vast-start\.sh/);
});

test('tool selection prefers successful machines, then verification, with cooldown first', () => {
  const q = m.toolOfferQuery();
  assert.equal(q.reliability.gte, .95);
  assert.equal(q.inet_down.gte, 500);
  assert.equal(q.inet_up.gte, 100);
  assert.equal(q.disk_bw.gte, 500);
  const offers = [offer(), offer({ id: 2, machine_id: 20, verified: true, dph_total: .25 })];
  assert.equal(m.chooseToolOffer(offers, new Set()).id, 2);
  const proven = new Map([[10, 80000]]);
  assert.equal(m.chooseToolOffer(offers, new Set(), proven).id, 1);
  assert.equal(m.chooseToolOffer(offers, new Set([10]), proven).id, 2);
});

test("incompatible drivers and unknown architectures cannot win on price", () => {
  assert.deepEqual(m.toolOfferQuery().cuda_max_good, { gte: 12.8 });
  for (const bad of [{ cuda_max_good: 12.4 }, { compute_cap: 750 }, { compute_cap: 1000 }, { compute_cap: undefined }, { compute_cap: 1300 }]) {
    assert.equal(m.chooseToolOffer([offer(bad)], new Set()), undefined);
  }
});

test("RTX 50 offers require CUDA 12.8 and an actual kernel check before reuse", () => {
  const card = offer({ gpu_name: "RTX 5070 Ti", compute_cap: 1200 });
  assert.ok(m.toolOfferQuery().compute_cap.in.includes(card.compute_cap));
  assert.equal(m.chooseToolOffer([card], new Set()), card);
  assert.equal(m.toolGpuCompatible(card, { ready: true }), false);
  assert.equal(m.toolGpuCompatible(card, { ready: true, cuda_verified: true }), true);
  assert.equal(m.toolGpuCompatible(offer(), { ready: true }), true);
  assert.equal(m.toolGpuCompatible({}, { ready: true }), false);
});
