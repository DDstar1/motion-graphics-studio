import test from 'node:test';
import assert from 'node:assert/strict';
import {vastFailureReason} from '../src/lib/vast-liveness-policy.ts';
const now=Date.now(), ago=ms=>new Date(now-ms).toISOString();
test('recent step 19 progress survives a stopped observation, including repeated observations',()=>{
 for(const age of [74_000,81_000])assert.equal(vastFailureReason({updated_at:ago(age),progress:{stage:'sampling',updated_at:ago(age)}},ago(17*60_000),ago(3*60_000),true,now),null);
});
test('confirmed stop needs grace and no recent heartbeat',()=>{
 const job={updated_at:ago(180_000)};
 assert.equal(vastFailureReason(job,ago(10*60_000),ago(10_000),true,now),null);
 assert.equal(vastFailureReason(job,ago(10*60_000),ago(180_000),true,now),'worker_stopped');
 assert.equal(vastFailureReason({...job,heartbeat_at:ago(30_000)},ago(10*60_000),ago(180_000),true,now),null);
});
test('heartbeats do not conceal frozen progress; quiet decoding gets its own deadline',()=>{
 const job={heartbeat_at:ago(30_000),progress:{stage:'finishing',updated_at:ago(12*60_000)}};
 assert.equal(vastFailureReason(job,ago(30*60_000),undefined,false,now),null);
 assert.equal(vastFailureReason({...job,progress:{stage:'sampling',updated_at:ago(12*60_000)}},ago(30*60_000),undefined,false,now),'stage_stalled');
 assert.equal(vastFailureReason({...job,heartbeat_at:ago(12*60_000),progress:{stage:'sampling',updated_at:ago(12*60_000)}},ago(30*60_000),undefined,false,now),'heartbeat_lost');
 assert.equal(vastFailureReason({updated_at:ago(10_000)},ago(91*60_000),undefined,false,now),'render_deadline');
});


test('loading deadline does not conceal a dead worker heartbeat', () => {
 const dead={heartbeat_at:ago(11*60_000),progress:{stage:'loading',updated_at:ago(12*60_000)}};
 assert.equal(vastFailureReason(dead,ago(13*60_000),undefined,false,now),'heartbeat_lost');
 assert.equal(vastFailureReason({...dead,heartbeat_at:ago(30_000)},ago(13*60_000),undefined,false,now),null,
  'Slow loading with fresh heartbeats keeps its stage allowance');
 assert.equal(vastFailureReason({...dead,progress:{stage:'loading',updated_at:ago(30_000)}},ago(13*60_000),undefined,false,now),null,
  'Recent progress is also liveness evidence');
 assert.equal(vastFailureReason({progress:{stage:'loading',updated_at:ago(11*60_000)}},ago(13*60_000),undefined,false,now),'heartbeat_lost',
  'An assigned worker cannot hide indefinitely by never sending a heartbeat');
});
