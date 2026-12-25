import test from 'node:test';
import assert from 'node:assert/strict';
import { annotateVastTransportError, boundedRetryAfter, safeVastOperationError,
  vastHttpRequestError } from '../src/lib/vast-operation-error.ts';
import { vastStartupWorkers } from '../src/lib/server/vast-render.ts';

test('HTTP diagnostics retain actionable status, method and safe path without credentials or query data', () => {
  const error = vastHttpRequestError('https://user:password@console.vast.ai/api/v1/instances/?api_key=secret&q=private', 'get', 429, '120');
  assert.equal(error.message, 'Vast request failed (429).');
  assert.deepEqual(safeVastOperationError(error), { error_category: 'provider_rejected', provider_method: 'GET',
    provider_endpoint: '/api/v1/instances/', provider_http_status: 429, retry_after_seconds: 120 });
  const stored = JSON.stringify(safeVastOperationError(error));
  for (const forbidden of ['password', 'secret', 'private', 'console.vast.ai', 'api_key']) assert.equal(stored.includes(forbidden), false);
  assert.equal(safeVastOperationError(vastHttpRequestError('https://provider.invalid/private-token/path?signature=secret', 'DELETE', 503, null))
    .provider_endpoint, '[redacted]');
});

test('Retry-After accepts seconds or HTTP dates and bounds the retained duration', () => {
  const now = Date.parse('2026-10-24T12:00:00Z');
  assert.equal(boundedRetryAfter('90', now), 90);
  assert.equal(boundedRetryAfter('999999', now), 3600);
  assert.equal(boundedRetryAfter('Sat, 24 Oct 2026 12:01:05 GMT', now), 65);
  assert.equal(boundedRetryAfter('Sat, 24 Oct 2026 11:59:00 GMT', now), 0);
  for (const value of [null, '', 'secret-token', 'https://private/path', '-1', '1.5']) assert.equal(boundedRetryAfter(value, now), undefined);
});

test('transport diagnostics omit arbitrary messages and causes while preserving original exceptions', () => {
  const cause = Object.assign(new Error('secret query URL'), { code: 'ECONNRESET', token: 'private-token' });
  const error = new TypeError('fetch https://user:password@host/path?key=secret failed', { cause });
  assert.equal(annotateVastTransportError(error, 'https://console.vast.ai/api/v0/instances/123/?key=secret', 'PUT'), error);
  assert.deepEqual(safeVastOperationError(error), { error_category: 'network', provider_method: 'PUT',
    provider_endpoint: '/api/v0/instances/123/', error_code: 'ECONNRESET' });
  const timeout = new DOMException('private-url', 'TimeoutError');
  annotateVastTransportError(timeout, 'https://run.vast.ai/route/?api_key=secret', 'POST');
  assert.equal(safeVastOperationError(timeout).error_category, 'timeout');
  assert.deepEqual(safeVastOperationError({ message: 'api_key=secret', detail: 'password' }), { error_category: 'operation' });
  assert.deepEqual(safeVastOperationError({ code: '23505', message: 'private row contents' }), { error_category: 'database', error_code: '23505' });
});

test('the real provider client emits bounded safe diagnostics for failed instance listings', async () => {
  const originalFetch = globalThis.fetch, previousKey = process.env.VASTAI_API_KEY;
  process.env.VASTAI_API_KEY = 'secret-key';
  globalThis.fetch = async () => Response.json({ error: 'secret response body', api_key: 'private-key' },
    { status: 429, headers: { 'Retry-After': '9000' } });
  try {
    await assert.rejects(vastStartupWorkers('standard'), error => {
      assert.equal(error.message, 'Vast request failed (429).');
      assert.deepEqual(safeVastOperationError(error), { error_category: 'provider_rejected', provider_method: 'GET',
        provider_endpoint: '/api/v1/instances/', provider_http_status: 429, retry_after_seconds: 3600 });
      assert.equal(JSON.stringify(safeVastOperationError(error)).includes('secret'), false);
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.VASTAI_API_KEY;
    else process.env.VASTAI_API_KEY = previousKey;
  }
});
