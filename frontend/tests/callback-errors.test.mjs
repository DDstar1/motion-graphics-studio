import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { classifyCallbackError } from '../src/lib/server/callback-errors.ts';

const fallback = 'Could not publish render.';

test('database errors returned as plain objects keep their real message', () => {
  // supabase-js returns { message, code, details, hint }, not an Error instance.
  const result = classifyCallbackError({ message: 'canceling statement due to statement timeout', code: '57014', details: null, hint: null }, fallback);
  assert.equal(result.message, 'canceling statement due to statement timeout');
  assert.equal(result.code, '57014');
  assert.equal(result.status, 503);
});

test('transient failures are retryable by the worker', () => {
  for (const error of [
    { message: 'deadlock detected', code: '40P01' },
    { message: 'could not obtain lock', code: '55P03' },
    { message: 'FetchError: fetch failed', code: '' },
    new Error('socket hang up'),
    undefined,
  ]) assert.equal(classifyCallbackError(error, fallback).status, 503);
  assert.equal(classifyCallbackError(undefined, fallback).message, fallback);
});

test('stale attempts and ended jobs are final conflicts', () => {
  assert.equal(classifyCallbackError({ message: 'STALE_RENDER_DELIVERY', code: '40001' }, fallback).status, 409);
  assert.equal(classifyCallbackError({ message: 'STALE_RENDER_ATTEMPT', code: '40001' }, fallback).status, 409);
  assert.equal(classifyCallbackError({ message: 'Render job is no longer active', code: 'P0001' }, fallback).status, 409);
});

test('malformed bodies and data defects stay permanent 400s', () => {
  const zod = (() => { try { z.object({ jobId: z.uuid() }).parse({ jobId: 'x' }); } catch (error) { return error; } })();
  assert.equal(classifyCallbackError(zod, fallback).status, 400);
  assert.equal(classifyCallbackError(new SyntaxError('Unexpected token'), fallback).status, 400);
  assert.equal(classifyCallbackError({ message: 'duplicate key value', code: '23505' }, fallback).status, 400);
  assert.equal(classifyCallbackError({ message: 'invalid input syntax', code: '22P02' }, fallback).status, 400);
});
