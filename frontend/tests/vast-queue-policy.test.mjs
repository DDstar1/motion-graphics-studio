import test from "node:test";
import assert from "node:assert/strict";
import { vastQueueAction, hasRecentVastStartupProgress } from "../src/lib/vast-queue-policy.ts";
const start="2026-10-09T00:00:00Z", at=Date.parse(start);
test("recovery is delayed and only attempted once per queued job",()=>{
 assert.equal(vastQueueAction(start,false,at+299999),"wait");
 assert.equal(vastQueueAction(start,false,at+300000),"recover");
 assert.equal(vastQueueAction(start,true,at+900000),"wait");
});
test("allocated workers get a bounded cold-start window rather than a false capacity failure",()=>{
 assert.equal(vastQueueAction(start,true,at+3600000,true),"wait");
 assert.equal(vastQueueAction(start,true,at+5399999,true),"wait");
 assert.equal(vastQueueAction(start,true,at+5400000,true),"timeout");
 assert.equal(vastQueueAction(start,true,at+3600000,false),"timeout");
});
test("slow cold starts remain queued at 30 minutes and recovery cannot extend the 60-minute deadline",()=>{
 assert.equal(vastQueueAction(start,true,at+1800000),"wait");
 assert.equal(vastQueueAction(start,false,at+1800000),"recover");
 assert.equal(vastQueueAction(start,true,at+3599999),"wait");
 for(const attempted of [true,false]) assert.equal(vastQueueAction(start,attempted,at+3600000),"timeout");
});

test("only recent preparation evidence allows the longer startup queue window",()=>{
 const now=at+70*60_000;
 const preparation={stage:'downloading',startup_evidence:'opaque',updated_at:new Date(now-60_000).toISOString(),started_at:start};
 assert.equal(hasRecentVastStartupProgress(preparation,now),true);
 assert.equal(vastQueueAction(start,true,now,hasRecentVastStartupProgress(preparation,now)),"wait");
 for(const progress of [null,{...preparation,stage:'handoff'},{...preparation,stage:'sampling'},
  {...preparation,stale:true},{...preparation,startup_evidence:undefined},
  {...preparation,updated_at:new Date(now-11*60_000).toISOString()},
  {...preparation,updated_at:new Date(now+1000).toISOString()}]) {
  assert.equal(hasRecentVastStartupProgress(progress,now),false);
  assert.equal(vastQueueAction(start,true,now,hasRecentVastStartupProgress(progress,now)),"timeout");
 }
});

test("a worker that only just reported ready keeps the startup window; an old ready marker does not",()=>{
 // 2026-12-07: the worker reached handoff at 62 minutes and the job failed
 // one second later with "No GPU became available".
 const now=at+62*60_000;
 const justReady={stage:'handoff',startup_evidence:'opaque',started_at:new Date(now-1000).toISOString(),updated_at:new Date(now-1000).toISOString()};
 assert.equal(hasRecentVastStartupProgress(justReady,now),true);
 assert.equal(vastQueueAction(start,true,now,hasRecentVastStartupProgress(justReady,now)),"wait");
 const longReady={...justReady,started_at:new Date(now-11*60_000).toISOString()};
 assert.equal(hasRecentVastStartupProgress(longReady,now),false);
 assert.equal(hasRecentVastStartupProgress({...justReady,stale:true},now),false);
 assert.equal(vastQueueAction(start,true,at+90*60_000,true),"timeout");
});
