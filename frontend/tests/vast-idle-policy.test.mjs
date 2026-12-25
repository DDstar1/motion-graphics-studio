import test from 'node:test';
import assert from 'node:assert/strict';
import {VAST_RENDER_IDLE_MS,renderedWorkerStillWarm} from '../src/lib/vast-idle-policy.ts';
import {vastStandbyEnabled,ensureVastStandbyCapacity} from '../src/lib/server/vast-render.ts';
import {maintainVastStandby} from '../src/lib/server/vast-standby.ts';

test('warm window is 10 minutes from the last render, with no warm allowance for a preparation-only wake',()=>{
 const now=Date.parse('2026-10-25T10:00:00Z');assert.equal(VAST_RENDER_IDLE_MS,600_000);
 assert.equal(renderedWorkerStillWarm(new Date(now-599_999).toISOString(),now),true);
 assert.equal(renderedWorkerStillWarm(new Date(now-600_000).toISOString(),now),false);
 assert.equal(renderedWorkerStillWarm(null,now),false);assert.equal(renderedWorkerStillWarm('invalid',now),false);
});
test('legacy standby flags cannot restart proactive rentals or provider access',async()=>{
 const old={...process.env},fetcher=globalThis.fetch;
 delete process.env.VAST_STANDBY_MODE;process.env.VAST_STANDBY_ENABLED='true';
 globalThis.fetch=()=>{throw Error('Disabled checker must not access database or provider');};
 try{
  assert.equal(vastStandbyEnabled(),false);assert.equal(vastStandbyEnabled('enhanced'),false);
  assert.deepEqual(await maintainVastStandby(),{status:'disabled'});
  await ensureVastStandbyCapacity(true);
 }finally{globalThis.fetch=fetcher;for(const k of Object.keys(process.env))if(!(k in old))delete process.env[k];Object.assign(process.env,old);}
});
