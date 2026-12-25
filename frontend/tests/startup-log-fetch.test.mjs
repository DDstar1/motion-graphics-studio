import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchStartupLog} from '../src/lib/startup-log-fetch.ts';

test('recovers when the signed log object becomes readable after two access errors',async()=>{
 let calls=0; const waits=[];
 const result=await fetchStartupLog('https://example.test/log',async(_url,options)=>{
  assert.equal(options.cache,'no-store');
  return ++calls<3?new Response('',{status:403}):new Response('downloading models');
 },async ms=>{waits.push(ms);});
 assert.equal(result,'downloading models'); assert.equal(calls,3); assert.deepEqual(waits,[1000,2000]);
});
test('network failures recover, persistent failures are bounded',async()=>{
 let calls=0;
 assert.equal(await fetchStartupLog('https://example.test/log',async()=>{calls++;throw Error('network');},async()=>{}),null);
 assert.equal(calls,4);
});
test('permanent client failures do not retry',async()=>{
 let calls=0;
 assert.equal(await fetchStartupLog('https://example.test/log',async()=>{calls++;return new Response('',{status:400});},async()=>{}),null);
 assert.equal(calls,1);
});
