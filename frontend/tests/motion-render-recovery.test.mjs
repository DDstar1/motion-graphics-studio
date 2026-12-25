import test from 'node:test';
import assert from 'node:assert/strict';
import {abandonedMotionRender} from '../src/lib/motion-render-recovery.ts';
const now = Date.parse('2026-12-25T06:00:00Z');
const row = {status:'queued',worker_job_id:null,created_at:'2026-12-25T05:09:17Z'};
test('an abandoned pre-submission row expires and recent booting work remains active',()=>{
 assert.ok(abandonedMotionRender(row,now));
 assert.equal(abandonedMotionRender({...row,created_at:new Date(now-179000).toISOString()},now),null);
 assert.equal(abandonedMotionRender({...row,created_at:'bad'},now),null);
});
test('a submitted render survives successful polls and temporary failures',()=>{
 const submitted={...row,worker_job_id:'job'};
 assert.equal(abandonedMotionRender(submitted,now),null);
 assert.equal(abandonedMotionRender(submitted,now,true),null);
 assert.ok(abandonedMotionRender(submitted,now+3600000,true));
 for(const status of ['completed','failed']) assert.equal(abandonedMotionRender({...row,status},now),null);
});
