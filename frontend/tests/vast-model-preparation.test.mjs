import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { maintainVastModelPreparation, getVastModelPreparationStatus } from '../src/lib/server/vast-model-preparation.ts';
import { PERSISTENT_VOLUMES } from '../src/lib/vast-model-volume-policy.ts';
// Production has persistent volumes off; these tests cover the volume logic itself.
PERSISTENT_VOLUMES.enabled = true;

async function fixture(run, overrides = {}) {
  const savedEnv = { ...process.env }, originalFetch = globalThis.fetch;
  const value = { enabled: true, checkedAt: '-infinity', state: { version: 1 }, lease: null,
    connections: [], volumes: [], events: [], providerReads: 0, ...overrides };
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: 'https://preparation-test.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'test', VASTAI_API_KEY: 'test', VAST_MODEL_PREPARATION_MODE: 'enabled', VAST_MODEL_VOLUMES_ENABLED: 'true' });
  globalThis.fetch = async (raw, options = {}) => {
    const url = new URL(raw), method = options.method ?? 'GET', body = options.body ? JSON.parse(options.body) : {};
    if (url.hostname === 'preparation-test.supabase.co') {
      if (url.pathname.endsWith('/comfyTR_vast_worker_events')) {
        if (value.auditFails) return Response.json({ message: 'fixture failure' }, { status: 503 });
        value.events.push(body); return Response.json({});
      }
      if (url.pathname.endsWith('/comfyTR_vast_volume_budget')) {
        assert.equal(method, 'GET');
        return Response.json({ state: { version: 1, known: {}, reservations: {} }, budget_usd: 35 });
      }
      assert.ok(url.pathname.endsWith('/comfyTR_vast_model_preparation'));
      if (method === 'GET') return Response.json({ enabled: value.enabled, checked_at: value.checkedAt, state: value.state });
      if (body.lease_token) {
        if (!value.enabled || value.lease && Date.parse(value.lease.lease_until) > Date.now()) return Response.json(null);
        value.lease = { lease_token: body.lease_token, lease_until: body.lease_until };
        return Response.json({ checked_at: value.checkedAt, state: structuredClone(value.state) });
      }
      if (url.searchParams.get('lease_token') !== `eq.${value.lease?.lease_token}`) return Response.json(null);
      if (body.state) {
        if (value.loseLease) return Response.json(null);
        value.state = structuredClone(body.state); value.checkedAt = body.checked_at;
        return Response.json({ id: 'models' });
      }
      if (body.lease_token === null) value.lease = null;
      return Response.json({});
    }
    // Any attempt to wake/rent a GPU, create storage, or start a copy fails the
    // fixture. Source configuration is a hard gate, even when a connection exists.
    assert.equal(url.hostname, 'console.vast.ai'); assert.equal(method, 'GET');
    assert.ok(['/api/v0/volumes', '/api/v0/users/cloud_integrations/'].includes(url.pathname));
    value.providerReads++;
    if (value.providerGate) await value.providerGate;
    if (value.providerFails) return Response.json({ secret: 'provider-response-secret' }, { status: 503 });
    return Response.json(url.pathname === '/api/v0/volumes' ? { volumes: value.volumes } : value.connections);
  };
  try { await run(value); }
  finally {
    globalThis.fetch = originalFetch;
    for (const key of Object.keys(process.env)) if (!(key in savedEnv)) delete process.env[key];
    Object.assign(process.env, savedEnv);
  }
}

test('enabled storage checker waits for a cloud connection without renting any resource', async () => {
  await fixture(async value => {
    const response = await maintainVastModelPreparation();
    assert.equal(response.status, 'waiting_for_cloud_connection');
    assert.equal(response.mode, 'model_storage'); assert.equal(response.interval_minutes, 10);
    assert.equal(value.providerReads, 2); assert.equal(value.events.length, 1);
    assert.equal(value.events[0].event, 'model_preparation_check');
    assert.equal(value.state.details.volume_budget.projected_monthly_usd, 0);
    assert.equal(value.state.details.storage_purchases, 0); assert.equal(value.lease, null);
    const status = await getVastModelPreparationStatus();
    assert.equal(status.available, true); assert.equal(status.enabled, true);
    assert.equal(status.status, 'waiting_for_cloud_connection');
  });
});

test('cloud credentials are neither returned nor logged and a connection alone cannot authorize purchases', async () => {
  await fixture(async value => {
    const response = await maintainVastModelPreparation();
    assert.equal(response.status, 'waiting_for_model_source');
    assert.equal(value.state.details.supported_cloud_connections, 1);
    for (const output of [response, value.state, value.events, await getVastModelPreparationStatus()])
      assert.ok(!JSON.stringify(output).includes('cloud-credential-secret'));
  }, { connections: [{ id: 12, cloud_type: 's3', access_key: 'cloud-credential-secret' }] });
});

test('chosen R2 source survives checks and other connected clouds cannot replace it', async () => {
  await fixture(async value => {
    const first = await maintainVastModelPreparation();
    assert.equal(first.status, 'waiting_for_r2_transfer_support');
    assert.deepEqual(value.state.source, { provider: 'r2', prefix: 'Workers_source_model/' });
    assert.deepEqual((await getVastModelPreparationStatus()).source, value.state.source);
    value.checkedAt = new Date(Date.now() - 600_001).toISOString();
    assert.equal((await maintainVastModelPreparation()).status, 'waiting_for_r2_transfer_support');
    assert.equal(value.state.details.source_provider, 'r2');
    assert.equal(value.state.details.storage_purchases, 0);
    assert.ok(!JSON.stringify([value.state, value.events]).includes('discard-this-secret'));
  }, { state: { version: 1, source: { provider: 'r2', prefix: 'Workers_source_model/', credential: 'discard-this-secret' } },
    connections: [{ id: 4, cloud_type: 'b2' }, { id: 5, cloud_type: 's3' }] });
});

test('a provider outage preserves the R2 preference without treating unknown inventory as ready', async () => {
  await fixture(async value => {
    assert.equal((await maintainVastModelPreparation()).status, 'unavailable');
    assert.deepEqual(value.state.source, { provider: 'r2', prefix: 'Workers_source_model/' });
    value.providerFails = false;
    value.checkedAt = new Date(Date.now() - 600_001).toISOString();
    assert.equal((await maintainVastModelPreparation()).status, 'waiting_for_r2_transfer_support');
  }, { state: { version: 1, source: { provider: 'r2', prefix: 'Workers_source_model/' } }, providerFails: true });
});

test('cadence survives requests and suppresses duplicate provider calls and audit rows for ten minutes', async () => {
  await fixture(async value => {
    await maintainVastModelPreparation();
    assert.equal((await maintainVastModelPreparation()).status, 'recent');
    assert.equal(value.providerReads, 2); assert.equal(value.events.length, 1);
    value.checkedAt = new Date(Date.now() - 600_001).toISOString();
    assert.equal((await maintainVastModelPreparation()).status, 'waiting_for_cloud_connection');
    assert.equal(value.providerReads, 4); assert.equal(value.events.length, 2);
  });
});

test('concurrent cron calls admit only one provider check under a dedicated lease', async () => {
  let resume;
  const providerGate = new Promise(resolve => { resume = resolve; });
  await fixture(async value => {
    const first = maintainVastModelPreparation();
    while (!value.providerReads) await new Promise(resolve => setImmediate(resolve));
    const second = await maintainVastModelPreparation();
    assert.equal(second.status, 'checking');
    resume(); await first;
    assert.equal(value.events.length, 1); assert.equal(value.providerReads, 2);
    assert.equal(value.lease, null);
  }, { providerGate });
});

test('unavailable provider inventory cannot be reported as empty storage or authorize work', async () => {
  await fixture(async value => {
    const response = await maintainVastModelPreparation();
    assert.equal(response.status, 'unavailable');
    assert.equal(value.state.details.reason, 'storage_preflight_unavailable');
    assert.equal(value.state.details.volume_budget, undefined);
    assert.ok(!JSON.stringify([response, value.state, value.events]).includes('provider-response-secret'));
    assert.equal((await maintainVastModelPreparation()).status, 'recent');
  }, { providerFails: true });
});

test('unknown volume prices block preflight rather than falsely reporting zero financial commitment', async () => {
  await fixture(async value => {
    assert.equal((await maintainVastModelPreparation()).status, 'unavailable');
    assert.equal(value.state.details.volume_budget, undefined);
  }, { volumes: [{ id: 2, storage_total_cost: null }] });
});

test('environment or database disable preserves the implementation without provider activity', async () => {
  await fixture(async value => {
    process.env.VAST_MODEL_PREPARATION_MODE = 'disabled';
    assert.equal((await maintainVastModelPreparation()).status, 'disabled');
    process.env.VAST_MODEL_PREPARATION_MODE = 'enabled'; value.enabled = false;
    assert.equal((await maintainVastModelPreparation()).status, 'disabled');
    assert.equal(value.providerReads, 0); assert.equal(value.events.length, 0);
  });
});

test('audit failure retains the durable latest status and cadence', async () => {
  await fixture(async value => {
    assert.equal((await maintainVastModelPreparation()).status, 'waiting_for_cloud_connection');
    assert.equal(value.state.status, 'waiting_for_cloud_connection');
    assert.equal((await maintainVastModelPreparation()).status, 'recent');
    assert.equal(value.lease, null);
  }, { auditFails: true });
});

test('lost lease prevents publishing a completed observation', async () => {
  await fixture(async value => {
    await assert.rejects(maintainVastModelPreparation(), /lease lost/);
    assert.equal(value.checkedAt, '-infinity'); assert.equal(value.events.length, 0);
    assert.equal(value.lease, null);
  }, { loseLease: true });
});

test('public cron route cannot invoke the preserved GPU standby supervisor', async () => {
  const source = await readFile(new URL('../src/app/api/cron/vast-standby/route.ts', import.meta.url), 'utf8');
  assert.ok(source.includes('maintainVastModelPreparation'));
  assert.ok(!source.includes('maintainVastStandby'));
  assert.ok(source.includes('no-store'));
});
