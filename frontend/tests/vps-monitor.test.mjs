import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

let sequence = 0;
async function route({ user = { email: 'owner' }, authError, snapshot = { checkedAt: new Date().toISOString() }, missing = false } = {}) {
  let reads = 0;
  const key = `vpsTest${sequence++}`;
  globalThis[key] = {
    authenticatedClient: async () => { if (authError) throw new Error(authError); return { user }; },
    isPlatformAdmin: user => user.email === 'owner',
    readFile: async path => { reads++; assert.equal(path, '/app/monitoring/status.json'); if (missing) throw new Error('ENOENT private path'); return JSON.stringify(snapshot); },
  };
  const source = ts.transpileModule(await readFile(new URL('../src/app/api/admin/vps/route.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText.replace(/import\s+\{([^}]+)\}\s+from\s+['"][^'"]+['"];?/g, (_, names) => `const {${names}} = globalThis.${key};`);
  const loaded = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}#${key}`);
  const response = await loaded.GET(new Request('https://www.clipweave.xyz/api/admin/vps'));
  delete globalThis[key];
  return { response, body: await response.json(), reads };
}
test('signed-out and non-owner requests cannot read host telemetry', async () => {
  for (const [options, status] of [[{ authError: 'AUTH_REQUIRED' }, 401], [{ user: { email: 'customer' } }, 403]]) {
    const result = await route(options);
    assert.equal(result.response.status, status);
    assert.equal(result.reads, 0);
    assert.match(result.response.headers.get('cache-control'), /no-store/);
  }
});
test('owner receives private fresh telemetry and old telemetry is visibly stale', async () => {
  for (const age of [0, 180000, -180000]) {
    const result = await route({ snapshot: { checkedAt: new Date(Date.now() - age).toISOString(), services: [] } });
    assert.equal(result.response.status, 200);
    assert.equal(result.body.stale, age !== 0);
    assert.equal(result.response.headers.get('vary'), 'Authorization');
  }
});
test('missing or malformed snapshots fail closed without revealing host paths', async () => {
  for (const options of [{ missing: true }, { snapshot: { checkedAt: 'bad' } }]) {
    const result = await route(options);
    assert.equal(result.response.status, 503);
    assert.doesNotMatch(JSON.stringify(result.body), /ENOENT|\/app/);
  }
});
