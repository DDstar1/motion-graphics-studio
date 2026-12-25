import { generatedAudioDetails } from '../src/lib/elevenlabs.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { createHash, createHmac } from 'node:crypto';
import * as s3 from '@aws-sdk/client-s3';
import * as presigner from '@aws-sdk/s3-request-presigner';
import ts from 'typescript';

const require = createRequire(import.meta.url);
process.env.SUPABASE_SERVICE_ROLE_KEY = 'background-sound-playback-test-signing-secret';
const origin = 'https://www.clipweave.xyz';
const owner = '10000000-0000-4000-8000-000000000001';
const otherOwner = '20000000-0000-4000-8000-000000000002';
const id = '30000000-0000-4000-8000-000000000003';
const otherId = '40000000-0000-4000-8000-000000000004';
const storagePath = `r2:audio/background-sounds/${owner}/${id}/validated.m4a`;
let moduleId = 0;

async function loadHandler(relativePath, dependencies) {
  dependencies = { "@/lib/elevenlabs": { generatedAudioDetails }, "../elevenlabs": { generatedAudioDetails }, "../elevenlabs.ts": { generatedAudioDetails }, ...dependencies };
  const source = await readFile(new URL(relativePath, import.meta.url), 'utf8');
  const key = `clipweave-playback-test-${moduleId++}`;
  globalThis[key] = dependencies;
  let code = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022,
  } }).outputText.replace(/import ["']server-only["'];\s*/g, '');
  code = code.replace(/import\s+(\{[^;]+?\})\s+from\s+["']([^"']+)["'];/g, (statement, bindings, specifier) => {
    if (Object.hasOwn(dependencies, specifier))
      return `const ${bindings.replace(/\bas\b/g, ':')} = globalThis[${JSON.stringify(key)}][${JSON.stringify(specifier)}];`;
    if (specifier === 'zod')
      return `import ${bindings} from ${JSON.stringify(pathToFileURL(require.resolve('zod')).href)};`;
    if (['@/lib/request-origin','../request-origin.ts'].includes(specifier)) return `import ${bindings} from ${JSON.stringify(new URL('../src/lib/request-origin.ts',import.meta.url).href)};`;
    if (specifier.startsWith('node:')) return statement;
    throw new Error(`Unmocked playback dependency: ${specifier}`);
  });
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}#${key}`);
}

const signing = await loadHandler('../src/lib/server/background-sounds.ts', {
  './video-storage': { deleteMedia: async () => {} },
});

function capability(now = Date.now()) {
  const url = new URL(signing.backgroundSoundAudioUrl(id, owner, now), origin);
  return { url, owner: url.searchParams.get('owner'), expires: Number(url.searchParams.get('expires')),
    signature: url.searchParams.get('signature') };
}

test('audio capabilities bind owner, asset and expiry without revealing storage locations or credentials', () => {
  const now = 1800000000000;
  const token = capability(now);
  assert.equal(token.url.pathname, `/api/background-sounds/${id}/audio`);
  assert.equal(token.owner, owner);
  assert.equal(token.expires, now / 1000 + 3600);
  assert.match(token.signature, /^[a-f0-9]{64}$/);
  assert.equal(signing.verifyBackgroundSoundAudio(id, owner, token.expires, token.signature, now), true);
  assert.equal(signing.verifyBackgroundSoundAudio(otherId, owner, token.expires, token.signature, now), false);
  assert.equal(signing.verifyBackgroundSoundAudio(id, otherOwner, token.expires, token.signature, now), false);
  assert.equal(signing.verifyBackgroundSoundAudio(id, owner, token.expires - 1, token.signature, now), false);
  assert.doesNotMatch(token.url.href, /r2:|validated\.m4a|signing-secret|SUPABASE|CLOUDFLARE/);
});

test('audio capability verification rejects expired/future tokens, malformed values and signature tampering', () => {
  const now = 1800000000000;
  const token = capability(now);
  const expired = capability(now - 3600 * 1000);
  const future = capability(now + 1000);
  assert.equal(signing.verifyBackgroundSoundAudio(id, owner, expired.expires, expired.signature, now), false);
  assert.equal(signing.verifyBackgroundSoundAudio(id, owner, future.expires, future.signature, now), false);
  for (const signature of ['', token.signature.slice(1), 'g'.repeat(64), token.signature.toUpperCase(),
    (token.signature[0] === '0' ? '1' : '0') + token.signature.slice(1)]) {
    assert.equal(signing.verifyBackgroundSoundAudio(id, owner, token.expires, signature, now), false);
  }
  for (const expires of [NaN, Infinity, token.expires + 0.5, Number.MAX_SAFE_INTEGER + 1])
    assert.equal(signing.verifyBackgroundSoundAudio(id, owner, expires, token.signature, now), false);
  assert.equal(signing.verifyBackgroundSoundAudio('not-an-id', owner, token.expires, token.signature, now), false);
  assert.equal(signing.verifyBackgroundSoundAudio(id, '../../another-owner', token.expires, token.signature, now), false);
});

test('rotating the signing key invalidates previously issued playback capabilities', () => {
  const now = 1800000000000, token = capability(now);
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  try {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'different-test-signing-key';
    assert.equal(signing.verifyBackgroundSoundAudio(id, owner, token.expires, token.signature, now), false);
  } finally { process.env.SUPABASE_SERVICE_ROLE_KEY = secret; }
});

async function fixture(options = {}) {
  const queries = [], signed = [], signedMethods = [];
  const row = { id, owner_id: options.rowOwner ?? owner, status: options.status ?? 'ready',
    storage_path: options.storagePath ?? storagePath };
  const db = { from(table) {
    const filters = [];
    const query = {
      select() { return query; },
      eq(column, value) { filters.push([column, value]); return query; },
      async maybeSingle() {
        queries.push({ table, filters });
        return { data: options.missing || !filters.every(([column, value]) => row[column] === value) ? null : row,
          error: options.dbError ? new Error('Database detail: private-secret') : null };
      },
    };
    return query;
  } };
  const route = await loadHandler('../src/app/api/background-sounds/[soundId]/audio/route.ts', {
    '@/lib/server/admin': { adminClient: () => db },
    '@/lib/server/background-sounds': signing,
    '@/lib/server/video-storage': { signedMediaUrl: async (path, method) => {
      signed.push(path);
      signedMethods.push(method);
      if (options.signingError) throw new Error('R2 signature failed: private-secret');
      return 'https://storage.invalid/private?signature=private-secret';
    } },
  });
  const context = { params: Promise.resolve({ soundId: options.id ?? id }) };
  const request = (url = capability().url, method = 'GET', headers = {}) => new Request(url, { method, headers });
  return { route, context, request, queries, signed, signedMethods };
}

test('signed audio GET streams bytes and forwards one Range without exposing the upstream URL', async t => {
  const f = await fixture(), calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, init });
    return new Response(new Uint8Array([11, 12, 13]), { status: 206,
      headers: { 'Content-Length': '3', 'Content-Range': 'bytes 2-4/20', Location: 'https://storage.invalid/private-secret' } });
  });
  const response = await f.route.GET(f.request(undefined, 'GET', { Range: 'bytes=2-4' }), f.context);
  assert.equal(response.status, 206);
  assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [11, 12, 13]);
  assert.equal(response.headers.get('content-type'), 'audio/mp4');
  assert.equal(response.headers.get('content-length'), '3');
  assert.equal(response.headers.get('content-range'), 'bytes 2-4/20');
  assert.equal(response.headers.get('accept-ranges'), 'bytes');
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('location'), null);
  assert.doesNotMatch(JSON.stringify([...response.headers]), /storage\.invalid|private-secret/);
  assert.deepEqual(f.signed, [storagePath]);
  assert.deepEqual(f.signedMethods, ['GET']);
  assert.deepEqual(f.queries[0].filters, [['id', id], ['owner_id', owner], ['status', 'ready']]);
  assert.equal(calls[0].init.headers.Range, 'bytes=2-4');
  assert.equal(calls[0].init.cache, 'no-store');
  assert.equal(calls[0].init.redirect, 'error');
});

test('audio HEAD returns metadata without an audio response body', async t => {
  const f = await fixture();
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    assert.equal(init.method, 'HEAD');
    return new Response(null, { status: 200, headers: { 'Content-Length': '128' } });
  });
  const response = await f.route.HEAD(f.request(undefined, 'HEAD'), f.context);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-length'), '128');
  assert.equal(response.body, null);
  assert.deepEqual(f.signedMethods, ['HEAD']);
});

// Recompute SigV4 with fake credentials to establish that the real storage
// helper binds its URL to HEAD versus GET. No request leaves the test process.
function sigV4Signature(url, method, secret) {
  const encode = value => encodeURIComponent(value).replace(/[!'()*]/g, character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
  const query = [...url.searchParams].filter(([name]) => name !== 'X-Amz-Signature')
    .map(([name, value]) => [encode(name), encode(value)]).sort(([a, av], [b, bv]) => {
      const left = a === b ? av : a, right = a === b ? bv : b;
      return left < right ? -1 : left > right ? 1 : 0;
    })
    .map(([name, value]) => `${name}=${value}`).join('&');
  const signedHeaders = url.searchParams.get('X-Amz-SignedHeaders');
  assert.equal(signedHeaders, 'host');
  const canonical = `${method}\n${url.pathname}\n${query}\nhost:${url.host}\n\n${signedHeaders}\nUNSIGNED-PAYLOAD`;
  const [, date, region, service, final] = url.searchParams.get('X-Amz-Credential').split('/');
  const scope = [date, region, service, final].join('/');
  const stringToSign = `AWS4-HMAC-SHA256\n${url.searchParams.get('X-Amz-Date')}\n${scope}\n${createHash('sha256').update(canonical).digest('hex')}`;
  let key = Buffer.from(`AWS4${secret}`);
  for (const value of [date, region, service, final]) key = createHmac('sha256', key).update(value).digest();
  return createHmac('sha256', key).update(stringToSign).digest('hex');
}

test('the real R2 presigner binds audio URLs to their requested GET or HEAD method', async () => {
  const values = { VIDEO_R2_ENDPOINT: 'https://storage.example.invalid', VIDEO_R2_ACCESS_KEY_ID: 'fixture-key',
    VIDEO_R2_SECRET_ACCESS_KEY: 'fixture-secret', VIDEO_R2_BUCKET: 'fixture-audio' };
  const prior = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
  Object.assign(process.env, values);
  try {
    const storage = await loadHandler('../src/lib/server/video-storage.ts', {
      '@aws-sdk/client-s3': s3,
      '@aws-sdk/s3-request-presigner': presigner,
      '../video-links.ts': { publicVideoForClient: () => { throw new Error('Unused video dependency'); } },
      '../media-links.ts': { publicR2MediaUrl: () => { throw new Error('Unused media dependency'); } },
    });
    for (const method of ['GET', 'HEAD']) {
      const url = new URL(await storage.signedMediaUrl(storagePath, method));
      assert.equal(url.hostname, 'storage.example.invalid');
      assert.equal(url.searchParams.get('X-Amz-Expires'), '3600');
      assert.ok(url.pathname.endsWith(storagePath.slice(3)));
      assert.equal(url.searchParams.get('X-Amz-Signature'), sigV4Signature(url, method, 'fixture-secret'));
      assert.notEqual(url.searchParams.get('X-Amz-Signature'), sigV4Signature(url, method === 'GET' ? 'HEAD' : 'GET', 'fixture-secret'));
    }
  } finally {
    for (const key of Object.keys(values)) {
      if (prior[key] === undefined) delete process.env[key]; else process.env[key] = prior[key];
    }
  }
});

test('invalid signatures, owner/asset swaps and expired URLs fail before database or storage access', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected fetch'); });
  const normal = capability().url;
  const malformed = new URL(normal); malformed.searchParams.set('expires', '1e100');
  const tampered = new URL(normal); tampered.searchParams.set('signature', '0'.repeat(64));
  const changedOwner = new URL(normal); changedOwner.searchParams.set('owner', otherOwner);
  for (const url of [malformed, tampered, changedOwner, capability(Date.now() - 3600 * 1000).url,
    new URL(`${origin}/api/background-sounds/${id}/audio`)]) {
    const f = await fixture();
    assert.equal((await f.route.GET(f.request(url), f.context)).status, 403);
    assert.deepEqual(f.queries, []);
    assert.deepEqual(f.signed, []);
  }
  const swapped = await fixture({ id: otherId });
  assert.equal((await swapped.route.GET(swapped.request(normal), swapped.context)).status, 403);
  assert.deepEqual(swapped.queries, []);
  assert.equal(fetch.mock.callCount(), 0);
});

test('signed capabilities still require an existing ready owner asset in its exact storage prefix', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected fetch'); });
  for (const options of [{ missing: true }, { rowOwner: otherOwner }, { status: 'pending' }, { status: 'processing' },
    { storagePath: `r2:audio/background-sounds/${otherOwner}/${id}/other.m4a` },
    { storagePath: `r2:audio/background-sounds/${owner}/${otherId}/other.m4a` }, { storagePath: 'r2:dispatch/private.json' }]) {
    const f = await fixture(options);
    assert.equal((await f.route.GET(f.request(), f.context)).status, 404);
    assert.deepEqual(f.signed, []);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('malformed or multipart Range requests fail without opening storage', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected fetch'); });
  for (const range of ['bytes=0-1,4-5', 'items=0-1', 'bytes=two-', 'bytes=-', `bytes=${'1'.repeat(101)}-`]) {
    const f = await fixture();
    assert.equal((await f.route.GET(f.request(undefined, 'GET', { Range: range }), f.context)).status, 416);
    assert.deepEqual(f.queries, []);
    assert.deepEqual(f.signed, []);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('upstream range failures preserve Content-Range and discard upstream bodies', async t => {
  const f = await fixture();
  let cancelled = false;
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
    cancel() { cancelled = true; },
  }), { status: 416, headers: { 'Content-Range': 'bytes */20' } }));
  const response = await f.route.GET(f.request(undefined, 'GET', { Range: 'bytes=100-' }), f.context);
  assert.equal(response.status, 416);
  assert.equal(response.headers.get('content-range'), 'bytes */20');
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(response.body, null);
  assert.equal(cancelled, true);
});

test('provider failures return a generic error without credentials or upstream body contents', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response('private-secret upstream diagnostics', { status: 403 }));
  for (const options of [{}, { dbError: true }, { signingError: true }]) {
    const f = await fixture(options);
    const response = await f.route.GET(f.request(), f.context);
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error, 'Sound preview is temporarily unavailable.');
  }
});
