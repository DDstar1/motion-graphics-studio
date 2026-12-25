import test from "node:test";
import assert from "node:assert/strict";
import { chargeReplacement, resetReplacementBudget, replacementBudgetUntil, demandResumeAction,
  stoppedForDemand, reserveReplacementBudget, releaseReplacementBudget,
  commitReplacementBudget } from "../src/lib/vast-demand-resume-policy.ts";

test("real demand retries at most three times before its original wake deadline", () => {
  const now = Date.parse("2026-10-24T12:00:00Z");
  assert.equal(demandResumeAction(undefined, now), "resume");
  const state = {firstRequestedAt:now,lastRequestedAt:now,attempts:1,accepted:1,firstAcceptedAt:now,failedObservations:0};
  assert.equal(demandResumeAction(state,now+59_999),"wait");
  assert.equal(demandResumeAction(state,now+60_000),"resume");
  state.attempts=3; state.failedObservations=2;
  assert.equal(demandResumeAction(state,now+179_999),"wait");
  assert.equal(demandResumeAction(state,now+180_000),"replace");
  assert.equal(demandResumeAction({...state,failedObservations:1},now+300_000),"wait");
});
test("unaccepted wakes replace after repeated stopped observations instead of resetting forever",()=>{
  const state={firstRequestedAt:0,lastRequestedAt:120_000,attempts:3,accepted:0,failedObservations:2};
  assert.equal(demandResumeAction(state,179_999),"wait");
  assert.equal(demandResumeAction(state,180_000),"replace");
  assert.equal(demandResumeAction(state,420_000),"replace");
  assert.equal(demandResumeAction({...state,failedObservations:0},420_000),"wait");
  assert.equal(demandResumeAction({...state,failedObservations:1},420_000),"wait");
});
test("late API acceptance and sparse polling cannot restart or extend the wake deadline",()=>{
  const state={firstRequestedAt:0,lastRequestedAt:120_000,attempts:3,accepted:1,firstAcceptedAt:120_000,failedObservations:2};
  assert.equal(demandResumeAction(state,180_000),"replace");
  assert.equal(demandResumeAction({...state,attempts:1,lastRequestedAt:0,accepted:0},600_000),"replace");
  assert.equal(demandResumeAction({...state,attempts:1,lastRequestedAt:0,failedObservations:1},600_000),"wait",
    "The elapsed deadline cannot send more PUTs while confirmation is incomplete");
});
test("provider active and uncertain states cannot be selected for demand replacement",()=>{
  assert.equal(stoppedForDemand({actual_status:"stopped",rentable:false}),true);
  assert.equal(stoppedForDemand({actual_status:"exited"}),true);
  assert.equal(stoppedForDemand({actual_status:"scheduling"}),true);
  for(const actual_status of ["running","loading","creating","initializing","unknown"])
    assert.equal(stoppedForDemand({actual_status}),false);
});
test("background maintenance keeps a daily cap through hourly resets until UTC midnight",()=>{
  const now=Date.parse("2026-10-24T12:00:00Z"),state={};
  assert.equal(chargeReplacement(state,now),true);
  assert.equal(chargeReplacement(state,now+1),true);
  assert.equal(chargeReplacement(state,now+2),false);
  assert.equal(state.replacementsToday,2);
  assert.equal(replacementBudgetUntil(state,now),Date.parse("2026-10-25T00:00:00Z"));
  resetReplacementBudget(state,now+3_600_001);
  assert.equal(state.attempts,0);
  assert.equal(state.replacementsToday,2);
  assert.equal(chargeReplacement(state,now+3_600_001),false);
  assert.equal(chargeReplacement(state,Date.parse("2026-10-25T00:00:00Z")),true);
  assert.equal(state.replacementsToday,1);
});
test("active demand has no hourly or daily allowance, including restored exhaustion",()=>{
  const now=Date.parse("2026-10-24T12:00:00Z"),maintenance={},demand={scope:"demand",exhaustedUntil:now+86_400_000};
  assert.ok(chargeReplacement(maintenance,now));assert.ok(chargeReplacement(maintenance,now+1));
  assert.equal(chargeReplacement(maintenance,now+2),false);
  for(let i=0;i<8;i++)assert.ok(chargeReplacement(demand,now+i));
  assert.equal(demand.attempts,8);assert.equal(replacementBudgetUntil(demand,now),0);
  const restored=JSON.parse(JSON.stringify(demand));assert.ok(chargeReplacement(restored,now+10));
  assert.equal(restored.replacementsToday,9);assert.equal(maintenance.replacementsToday,2);
});
test("active demand continues across UTC midnight without waiting for an hourly reset",()=>{
  const now=Date.parse("2026-10-24T23:30:00Z"),midnight=Date.parse("2026-10-25T00:00:00Z"),demand={scope:"demand"};
  assert.ok(reserveReplacementBudget(demand,now,"before-midnight-1"));
  assert.ok(reserveReplacementBudget(demand,now+1,"before-midnight-2"));
  assert.ok(reserveReplacementBudget(demand,midnight,"after-midnight"));
  assert.equal(replacementBudgetUntil(demand,midnight),0);assert.equal(demand.replacementsToday,1);
});
test("demand reservation retries, cancellation and commit retain the same durable receipt safety",()=>{
  const now=Date.parse("2026-10-24T12:00:00Z"),demand={scope:"demand"};
  const first=reserveReplacementBudget(demand,now,"demand-first");
  assert.deepEqual(reserveReplacementBudget(demand,now+1,"demand-first"),first);
  const second=reserveReplacementBudget(demand,now+2,"demand-second");
  assert.ok(reserveReplacementBudget(demand,now+3,"demand-third"));
  assert.equal(replacementBudgetUntil(demand,now+3),0);
  assert.equal(releaseReplacementBudget(demand,first,now+4),true);
  assert.equal(releaseReplacementBudget(demand,structuredClone(first),now+5),false);
  assert.equal(replacementBudgetUntil(demand,now+5),0);
  assert.equal(commitReplacementBudget(demand,second,now+6),true);
  assert.equal(releaseReplacementBudget(demand,second,now+7),false);
  assert.ok(reserveReplacementBudget(demand,now+8,"demand-third"));
  assert.equal(demand.attempts,2);
  assert.equal(demand.scope,"demand");
});

test("a durable reservation charges once, and a cancelled receipt releases exactly its quota once",()=>{
  const now=Date.parse("2026-10-24T12:00:00Z"),state={};
  const first=reserveReplacementBudget(state,now,"first");
  assert.deepEqual(reserveReplacementBudget(state,now+1,"first"),first);
  assert.equal(state.replacementsToday,1);assert.equal(state.attempts,1);
  const second=reserveReplacementBudget(state,now+2,"second");
  assert.ok(second);assert.equal(reserveReplacementBudget(state,now+3,"third"),null);
  assert.equal(replacementBudgetUntil(state,now),Date.parse("2026-10-25T00:00:00Z"));
  assert.equal(releaseReplacementBudget(state,first,now+4),true);
  assert.equal(state.replacementsToday,1);assert.equal(state.attempts,1);
  assert.equal(replacementBudgetUntil(state,now+4),0,"Refunded quota must remove the cached exhausted boundary");
  assert.equal(releaseReplacementBudget(state,structuredClone(first),now+5),false);
  assert.equal(reserveReplacementBudget(state,now+6,"first"),null,"A settled operation cannot reserve twice");
  assert.equal(state.replacementsToday,1);assert.equal(state.attempts,1);
  assert.ok(reserveReplacementBudget(state,now+7,"third"));
});

test("committed and legacy receiptless deletions cannot return allowance",()=>{
  const now=Date.parse("2026-10-24T12:00:00Z"),state={};
  const receipt=reserveReplacementBudget(state,now,"deletion");
  assert.equal(commitReplacementBudget(state,receipt,now+1),true);
  assert.equal(commitReplacementBudget(state,structuredClone(receipt),now+2),true);
  assert.equal(releaseReplacementBudget(state,receipt,now+3),false);
  assert.equal(releaseReplacementBudget(state,undefined,now+3),false);
  assert.equal(state.replacementsToday,1);assert.equal(state.attempts,1);
  const reserved=reserveReplacementBudget(state,now+4,"cancelled");
  assert.equal(releaseReplacementBudget(state,reserved,now+5),true);
  assert.equal(commitReplacementBudget(state,reserved,now+6),false);
});

test("refunds never decrement another hourly window or UTC day's replacement charges",()=>{
  const now=Date.parse("2026-10-24T12:00:00Z"),hourState={};
  const early=reserveReplacementBudget(hourState,now,"early");
  resetReplacementBudget(hourState,now+3_600_001);
  assert.ok(reserveReplacementBudget(hourState,now+3_600_002,"late"));
  assert.equal(releaseReplacementBudget(hourState,early,now+3_600_003),true);
  assert.equal(hourState.attempts,1,"A late refund cannot subtract the newer hourly charge");
  assert.equal(hourState.replacementsToday,1,"The same-day charge can still be refunded");
  const beforeMidnight=Date.parse("2026-10-24T23:30:00Z"),nextDay=Date.parse("2026-10-25T00:00:00Z"),dayState={};
  const yesterday=reserveReplacementBudget(dayState,beforeMidnight,"yesterday");
  resetReplacementBudget(dayState,nextDay);
  assert.ok(reserveReplacementBudget(dayState,nextDay+1,"today"));
  assert.equal(releaseReplacementBudget(dayState,yesterday,nextDay+2),true);
  assert.equal(dayState.replacementsToday,1,"A previous-day refund cannot subtract today's charge");
  assert.equal(dayState.attempts,1,"The matching hourly charge is independently refundable");
});

test("reservation settlement preserves an independent cooldown and prunes only old settled receipts",()=>{
  const now=Date.parse("2026-10-24T12:00:00Z"),state={};
  const pending=reserveReplacementBudget(state,now,"pending");
  const cancelled=reserveReplacementBudget(state,now+1,"cancelled");
  const unrelated=now+600_000;state.exhaustedUntil=unrelated;
  assert.equal(releaseReplacementBudget(state,cancelled,now+2),true);
  assert.equal(state.exhaustedUntil,unrelated);
  const tomorrow=Date.parse("2026-10-25T00:00:00Z");
  resetReplacementBudget(state,tomorrow);
  assert.equal(state.replacementReservations.cancelled,undefined);
  assert.equal(state.replacementReservations.pending.status,"reserved","Ambiguous persisted operations retain their receipt");
  assert.equal(releaseReplacementBudget(state,cancelled,tomorrow),false);
  assert.equal(commitReplacementBudget(state,pending,tomorrow),true);
  resetReplacementBudget(state,tomorrow+1);
  assert.equal(state.replacementReservations.pending,undefined);
});

test("malformed, mismatched and future reservation receipts cannot alter counters",()=>{
  const now=Date.parse("2026-10-24T12:00:00Z"),state={};
  const receipt=reserveReplacementBudget(state,now,"valid");
  for(const candidate of [{...receipt,id:"unknown"},{...receipt,chargedAt:now+1},
    {...receipt,resetAt:receipt.resetAt+1},{...receipt,replacementDay:"2026-10-23"},
    {...receipt,chargedAt:Number.MAX_SAFE_INTEGER}]) {
    assert.equal(releaseReplacementBudget(state,candidate,now+10),false);
    assert.equal(commitReplacementBudget(state,candidate,now+10),false);
  }
  assert.equal(releaseReplacementBudget(state,receipt,now-1),false);
  assert.equal(reserveReplacementBudget(state,Number.MAX_SAFE_INTEGER,"invalid-time"),null);
  assert.equal(reserveReplacementBudget(state,now,"__proto__"),null);
  assert.equal(state.replacementsToday,1);assert.equal(state.attempts,1);
});
