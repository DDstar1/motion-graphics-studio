import test from 'node:test';
import assert from 'node:assert/strict';
import {sleepCheckedStandby, waitForStandbyReady, standbyIdleReady} from '../src/lib/vast-standby-readiness.ts';
const healthy={ready:true,busy:false,active_job_ids:[],profile:'standard',protocol:1};

test('successful check explicitly releases preparation and requests sleep in the same operation',async()=>{
 const calls=[];
 const result=await sleepCheckedStandby({health:async()=>healthy,allowed:async()=>true,
  releasePreparation:async()=>calls.push('release'),recordIntent:async()=>calls.push('intent'),
  stop:async()=>calls.push('stop'),recordRequested:async()=>calls.push('requested')});
 assert.equal(result,'sleep_requested');assert.deepEqual(calls,['release','intent','stop','requested']);
});
test('a render submitted during the audit write or an expired maintenance lease vetoes sleep',async()=>{
 let allowed=true,stops=0;
 const deps={health:async()=>healthy,allowed:async()=>allowed,releasePreparation:async()=>{},
  recordIntent:async()=>{allowed=false;},stop:async()=>{stops++;},recordRequested:async()=>{}};
 assert.equal(await sleepCheckedStandby(deps),'protected');assert.equal(stops,0);
 assert.equal(await sleepCheckedStandby(deps),'protected');assert.equal(stops,0);
});
test('busy, unready, unknown and wrong-profile health never authorize sleep',async()=>{
 for(const health of [{...healthy,busy:true},{...healthy,active_job_ids:['new-render']},
  {...healthy,ready:false},{...healthy,active_job_ids:undefined},{...healthy,profile:'enhanced'},{}]) {
  assert.equal(standbyIdleReady(health),false);
  let stops=0;
  assert.equal(await sleepCheckedStandby({health:async()=>health,allowed:async()=>true,
   releasePreparation:async()=>{},recordIntent:async()=>{},stop:async()=>{stops++;},recordRequested:async()=>{}}),'protected');
  assert.equal(stops,0);
 }
});
test('wake polling finds readiness within the same HTTP invocation, stops for a render, and is bounded',async()=>{
 let now=0,probes=0;
 const deps={now:()=>now,pause:async()=>{now+=10000;},allowed:async()=>true,
  observe:async()=>++probes===3?healthy:null};
 assert.equal(await waitForStandbyReady(deps),'ready');assert.equal(now,20000);
 now=0;probes=0;
 assert.equal(await waitForStandbyReady({...deps,observe:async()=>null}),'waking');assert.equal(now,60000);
 assert.equal(await waitForStandbyReady({...deps,allowed:async()=>false}),'protected');
 assert.equal(await waitForStandbyReady({...deps,observe:async()=>({...healthy,busy:true})}),'protected');
});
test('audit or provider failure cannot claim successful sleep',async()=>{
 let stops=0,recorded=0;
 const deps={health:async()=>healthy,allowed:async()=>true,releasePreparation:async()=>{},
 recordIntent:async()=>{throw new Error('audit unavailable');},stop:async()=>{stops++;},recordRequested:async()=>{recorded++;}};
 await assert.rejects(sleepCheckedStandby(deps),/audit/);assert.equal(stops,0);
 await assert.rejects(sleepCheckedStandby({...deps,recordIntent:async()=>{},stop:async()=>{throw new Error('provider rejected');}}),/provider/);
 assert.equal(recorded,0);
});
