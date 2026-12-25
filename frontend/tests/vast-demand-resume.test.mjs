import test from "node:test";
import assert from "node:assert/strict";
import { resumeVastForDemand, recordVastDemandReady } from "../src/lib/server/vast-demand-resume.ts";
import { checkVastStartup } from "../src/lib/server/vast-startup-watchdog.ts";
import { reserveReplacementBudget } from "../src/lib/vast-demand-resume-policy.ts";

const worker={id:123,machine_id:456,num_gpus:1,gpu_ids:null,cur_state:"stopped",label:"clipweave-minimax-h3:38350:48221",actual_status:"stopped",intended_status:"stopped",rentable:false};
async function fixture(run,overrides={}) {
  const previous={...process.env},originalFetch=globalThis.fetch,originalNow=Date.now;
  const value={now:Date.parse("2026-10-24T12:00:00Z"),state:{standbyUnrelated:"preserved"},workers:[worker],jobs:[],events:[],writes:[],trace:[],lease:null,...overrides};
  Object.assign(process.env,{NEXT_PUBLIC_SUPABASE_URL:"https://resume-test.supabase.co",SUPABASE_SERVICE_ROLE_KEY:"test-only",VASTAI_API_KEY:"test-only",VAST_INT8_ENDPOINT_ID:"38350",VAST_INT8_ENDPOINT_NAME:"clipweave-minimax-h3"});
  Date.now=()=>value.now;
  globalThis.fetch=async(url,options={})=>{
    const target=new URL(url),method=options.method??"GET",body=options.body?JSON.parse(options.body):{};
    if(target.hostname==="resume-test.supabase.co") {
      if(target.pathname.endsWith("/comfyTR_vast_worker_events")){value.events.push(body);return Response.json({});}
      if(target.pathname.endsWith("/comfyTR_render_jobs")){
        value.onJobs?.(value,target);
        const ownId=target.searchParams.get("id")?.replace(/^eq\./,"");
        if(ownId){
          const caller=Object.hasOwn(value,"caller")?value.caller:value.jobs.find(row=>row.id===ownId)??
            {id:ownId,status:"queued",runpod_job_id:`vast:dispatching:${ownId}`,worker_metadata:{},heartbeat_at:null};
          return Response.json(caller);
        }
        return Response.json(value.jobs);
      }
      if(target.pathname.endsWith("/comfyTR_vast_startup_watchdog")) {
        if(method==="POST")return Response.json({});
        if(method==="GET")return Response.json(value.lease);
        if(body.lease_token){
          if(value.busy)return Response.json(null);
          value.lease={lease_token:body.lease_token,lease_until:body.lease_until};
          return Response.json({state:structuredClone(value.state)});
        }
        if(body.state){
          assert.equal(target.searchParams.get("lease_token"),`eq.${value.lease.lease_token}`);
          value.state=structuredClone(body.state);value.trace.push("saved");return Response.json({profile:"standard"});
        }
        if(body.lease_token===null)value.lease=null;
        return Response.json({});
      }
    }
    if(target.pathname==="/api/v1/instances/"){
      value.onList?.(value);
      if(value.listError)throw value.listError;
      if(value.listStatus)return Response.json({detail:"Fixture provider state unavailable"},{status:value.listStatus});
      return Response.json({instances:value.workers});
    }
    if(target.pathname==="/api/v0/autojobs/")return Response.json({results:[{id:48221,endpoint_id:38350,
      search_query:{machine_id:{notin:[999]},gpu_ram:{gte:24000}}}]});
    if(target.pathname==="/api/v0/autojobs/48221/"){
      value.exclusions??=[];value.exclusions.push(body);value.trace.push("exclude-host");
      if(value.exclusionStatus)return Response.json({error:"unavailable"},{status:value.exclusionStatus});
      return Response.json({success:true});
    }
    if(target.pathname==="/api/v0/instances/123/") {
      if(method==="GET"){
        value.trace.push("detail");
        value.onDetail?.(value);
        if(value.detailError)throw value.detailError;
        if(value.detailStatus)return Response.json(value.detailResponse??{detail:"Fixture provider details unavailable"},{status:value.detailStatus});
        return Response.json({success:true,instances:Object.hasOwn(value,"detail")?value.detail:value.workers.find(row=>row.id===123)??null});
      }
      value.writes.push({method,body});value.trace.push(method);
      if(method==="PUT")assert.ok(value.state.demandResumes[123].attempts>0,"Resume intent must be durable before provider PUT");
      if(method==="PUT"&&value.wakeError)throw value.wakeError;
      if(method==="PUT"&&value.wakeStatus)return Response.json({detail:"Fixture wake rejected"},{status:value.wakeStatus});
      if(method==="DELETE"&&!value.keepListedAfterDelete&&!value.rejectDelete)value.workers=[];
      if(method==="DELETE"&&value.deleteError)throw value.deleteError;
      return Response.json({success:method==="DELETE"?!value.rejectDelete:!value.reject});
    }
    throw new Error(`Unexpected request ${method} ${target.pathname}`);
  };
  try{await run(value);}finally{
    globalThis.fetch=originalFetch;Date.now=originalNow;
    for(const key of Object.keys(process.env))if(!(key in previous))delete process.env[key];
    Object.assign(process.env,previous);
  }
}

test("demand persists immediate wake, spaces three retries, then charges its separate replacement ledger",async()=>{
 await fixture(async value=>{
  assert.equal((await resumeVastForDemand("standard","job")).status,"resuming");
  assert.ok(value.trace.indexOf("saved")<value.trace.indexOf("PUT"));
  value.now+=59_999;assert.equal((await resumeVastForDemand("standard","job")).status,"resume_waiting");
  assert.equal(value.writes.length,1);
  value.now+=1;await resumeVastForDemand("standard","job");
  value.now+=60_000;await resumeVastForDemand("standard","job");
  assert.equal(value.writes.filter(row=>row.method==="PUT").length,3);
  value.now+=60_000;assert.equal((await resumeVastForDemand("standard","job")).status,"replaced");
  assert.equal(value.writes.filter(row=>row.method==="DELETE").length,1);
  assert.equal(value.state.demandReplacementBudget.replacementsToday,1);assert.equal(value.state.demandReplacementBudget.attempts,1);
  assert.equal(value.state.replacementsToday,0);assert.equal(value.state.attempts,undefined);
  assert.ok(value.trace.indexOf("exclude-host")<value.trace.indexOf("DELETE"),"Exclude the failed host before deletion releases capacity");
  assert.deepEqual(JSON.parse(value.exclusions[0].search_params.match(/machine_id notin (\[[^\]]+\])/)[1]).sort((a,b)=>a-b),[456,999]);
  assert.equal(value.state.standbyUnrelated,"preserved");
  assert.equal(value.events.filter(row=>row.event==="demand_resume_retry").length,2);
 });
});
test("active assignments and other dispatchers veto removal before budget is charged",async()=>{
 for(const job of [{id:"other",runpod_job_id:"vast:direct:other",worker_metadata:{vast_worker:{instance_id:123}}},
   {id:"other",runpod_job_id:"vast:dispatching:other",worker_metadata:{}}]) {
  await fixture(async value=>{
   value.state.demandResumes={123:{firstRequestedAt:value.now-180_000,lastRequestedAt:value.now-60_000,
    attempts:3,accepted:1,firstAcceptedAt:value.now-180_000,failedObservations:2}};
   assert.equal((await resumeVastForDemand("standard","job")).status,"protected");
   assert.deepEqual(value.writes,[]);assert.equal(value.state.replacementsToday,0);
  },{jobs:[job]});
 }
});
test("three unaccepted wakes with fresh stopped observations replace after the original three-minute deadline",async()=>{
 await fixture(async value=>{
  for(let i=0;i<3;i++){assert.equal((await resumeVastForDemand("standard","job")).status,"resume_failed");value.now+=60_000;}
  const original=value.state.demandResumes[123].firstRequestedAt;
  assert.equal(value.state.demandResumes[123].accepted,0);
  assert.equal((await resumeVastForDemand("standard","job")).status,"replaced");
  assert.equal(value.writes.filter(row=>row.method==="PUT").length,3);
  assert.equal(value.writes.filter(row=>row.method==="DELETE").length,1);
  assert.equal(value.state.demandPreparationStartedAt,original+180_000);
  assert.equal(value.state.demandReplacementBudget.attempts,1);
 },{reject:true});
});
test("authenticated readiness records real resume duration and clears the old idle cycle",async()=>{
 await fixture(async value=>{
  const first=await resumeVastForDemand("standard","job");value.now+=25_000;
  await recordVastDemandReady("standard",123,first.resume.startedAt);
  const ready=value.events.find(row=>row.event==="worker_ready");
  assert.equal(ready.duration_ms,25_000);assert.equal(ready.details.kind,"resume");
  assert.equal(value.state.demandResumes[123],undefined);
  value.now+=1_000;await resumeVastForDemand("standard","next-job");
  assert.equal(value.state.demandResumes[123].attempts,1);
 });
});
test("an active maintenance lease blocks every provider mutation",async()=>{
 await fixture(async value=>{assert.equal((await resumeVastForDemand("standard","job")).status,"maintenance");assert.deepEqual(value.writes,[]);},{busy:true});
});
test("spent standby quota does not block real wakes, running capacity, or demand recruitment",async()=>{
 await fixture(async value=>{
  Object.assign(value.state,{replacementDay:"2026-10-24",replacementsToday:2,exhaustedUntil:value.now+43_200_000});
  const resumed=await resumeVastForDemand("standard","job");
  assert.equal(resumed.status,"resuming");assert.equal(resumed.recruitmentBlocked,true);
  value.workers=[{...worker,actual_status:"running",intended_status:"running"}];
  const running=await resumeVastForDemand("standard","job");
  assert.equal(running.status,"already_starting");assert.equal(running.recruitmentBlocked,false);
  assert.equal(value.writes.length,1);
  value.workers=[];
  const empty=await resumeVastForDemand("standard","job");
  assert.equal(empty.status,"requesting_capacity");assert.equal(empty.recruitmentBlocked,false);
  assert.equal(value.state.replacementsToday,2);assert.equal(value.state.demandReplacementBudget.attempts,undefined);
 });
});
test("charged replacement intent survives a crashed invocation without charging twice",async()=>{
 await fixture(async value=>{
  Object.assign(value.state,{replacementDay:"2026-10-24",replacementsToday:1,attempts:1,resetAt:value.now+3_600_000,
    demandPending:{instanceId:123}});
  assert.equal((await resumeVastForDemand("standard","job")).status,"replaced");
  assert.equal(value.state.replacementsToday,1);assert.equal(value.state.attempts,1);
  assert.equal(value.state.demandPending,undefined);
 });
});
test("replaying a charged replacement preserves its original recruitment clock",async()=>{
 await fixture(async value=>{
  Object.assign(value.state,{replacementDay:"2026-10-24",replacementsToday:2,attempts:2,resetAt:value.now+3_600_000,
    demandPending:{instanceId:123,requestedAt:value.now-30_000}});
  const replay=await resumeVastForDemand("standard","job");
  assert.equal(replay.status,"replaced");assert.equal(replay.recruitmentBlocked,false);
  const pending=await resumeVastForDemand("standard","job");
  assert.equal(pending.status,"requesting_capacity");assert.equal(pending.recruitmentBlocked,false);
  assert.equal(value.state.replacementsToday,2);
  assert.equal(value.state.demandPreparationStartedAt,value.now-30_000);
  assert.equal(value.state.demandRecruitmentPending.startedAt,value.now-30_000);
 });
});
test("a worker that starts running during final deletion checks is protected and its old intent cancelled",async()=>{
 await fixture(async value=>{
  let reads=0;value.onList=current=>{if(++reads===3)current.workers=[{...worker,actual_status:"running"}];};
  value.state.demandResumes={123:{firstRequestedAt:value.now-180_000,lastRequestedAt:value.now-60_000,
    attempts:3,accepted:1,firstAcceptedAt:value.now-180_000,failedObservations:2}};
  assert.equal((await resumeVastForDemand("standard","job")).status,"protected");
  assert.equal(value.writes.some(row=>row.method==="DELETE"),false);
  assert.equal(value.state.demandPending,undefined);
 });
});
test("a slow admission query that expires the maintenance lease vetoes deletion",async()=>{
 await fixture(async value=>{
  value.onJobs=current=>{current.now+=121_000;};
  value.state.demandResumes={123:{firstRequestedAt:value.now-180_000,lastRequestedAt:value.now-60_000,
    attempts:3,accepted:1,firstAcceptedAt:value.now-180_000,failedObservations:2}};
  assert.equal((await resumeVastForDemand("standard","job")).status,"protected");
  assert.equal(value.writes.some(row=>row.method==="DELETE"),false);
 });
});
test("a successful handoff whose readiness lease was busy clears stale retries before the next normal idle wake",async()=>{
 await fixture(async value=>{
  const startedAt=value.now-180_000;
  value.state.demandResumes={123:{firstRequestedAt:startedAt,lastRequestedAt:value.now-60_000,
    attempts:3,accepted:3,firstAcceptedAt:startedAt,failedObservations:3}};
  value.busy=true;await recordVastDemandReady("standard",123,startedAt);
  assert.equal(value.state.demandResumes[123].attempts,3,"Busy readiness update leaves old cycle until reconciliation");
  value.busy=false;
  value.jobs=[{id:"prior-render",runpod_job_id:"vast:direct:prior",worker_metadata:{
    vast_worker:{instance_id:123},vast_assigned_at:new Date(value.now-30_000).toISOString()}}];
  const result=await resumeVastForDemand("standard","next-job");
  assert.equal(result.status,"resuming");assert.equal(value.state.demandResumes[123].attempts,1);
  assert.equal(value.writes.some(row=>row.method==="DELETE"),false);
  assert.ok(value.events.some(row=>row.event==="worker_ready"&&row.details.timing==="recovered_handoff"));
 });
});
test("a real handoff records a tracked initial preparation once, using its preparation clock",async()=>{
 await fixture(async value=>{
  value.state.standbyRecruitingAt=value.now-120_000;value.state.standbyPreparationStartedAt=value.now-120_000;
  await recordVastDemandReady("standard",123);
  await recordVastDemandReady("standard",123);
  const events=value.events.filter(row=>row.event==="worker_ready");
  assert.equal(events.length,1);assert.equal(events[0].details.kind,"cold_start");assert.equal(events[0].duration_ms,120_000);
  assert.equal(value.state.standbyWorkers[123].preparing,false);assert.equal(value.state.standbyWorkers[123].readyAt,value.now);
 });
});
test("queued demand cancels an unattempted standby removal and starts a fresh real wake without another replacement charge",async()=>{
 await fixture(async value=>{
  Object.assign(value.state,{replacementDay:"2026-10-24",replacementsToday:1,attempts:1,resetAt:value.now-1,
    standbyReplacementPending:{instanceId:123,machineId:456,gpuIds:[789],requestedAt:value.now-60_000,phase:"remove"},
    demandPending:{instanceId:123,requestedAt:value.now-60_000},
    demandResumes:{123:{firstRequestedAt:value.now-180_000,lastRequestedAt:value.now-60_000,attempts:3,accepted:3,
      firstAcceptedAt:value.now-180_000,failedObservations:3}}});
  assert.equal((await resumeVastForDemand("standard","queued-after-intent")).status,"resuming");
  assert.equal(value.state.standbyReplacementPending,undefined);assert.equal(value.state.demandPending,undefined);
  assert.equal(value.state.demandResumes[123].attempts,1);
  assert.equal(value.state.attempts,1,"An active standby intent protects the original hourly budget window");
  assert.equal(value.state.replacementsToday,1);assert.equal(value.writes.some(row=>row.method==="DELETE"),false);
 });
});
test("queued demand releases a new unattempted standby reservation exactly once before waking",async()=>{
 await fixture(async value=>{
  const budgetReservation=reserveReplacementBudget(value.state,value.now-60_000,"standby-before-demand");
  value.state.standbyReplacementPending={instanceId:123,machineId:456,gpuIds:[789],requestedAt:value.now-60_000,
    phase:"remove",budgetReservation};
  assert.equal((await resumeVastForDemand("standard","queued-after-intent")).status,"resuming");
  assert.equal(value.state.standbyReplacementPending,undefined);
  assert.equal(value.state.replacementsToday,0);assert.equal(value.state.attempts,0);
  assert.equal(value.state.replacementReservations[budgetReservation.id].status,"released");
  assert.ok(value.events.some(row=>row.event==="replacement_cancelled"&&row.details.replacement_budget_released===true));
  value.now+=60_000;
  await resumeVastForDemand("standard","another-queued-job");
  assert.equal(value.state.replacementsToday,0);assert.equal(value.state.attempts,0,"Later demand cannot refund the same receipt again");
 });
});
test("demand completes an already-started standby removal and recruits with its original charged permit",async()=>{
 await fixture(async value=>{
  Object.assign(value.state,{replacementDay:"2026-10-24",replacementsToday:2,attempts:2,resetAt:value.now+3_600_000,
    standbyReplacementPending:{instanceId:123,machineId:456,gpuIds:[789],requestedAt:value.now-60_000,
      phase:"remove",removalMayHaveStarted:true}});
  const result=await resumeVastForDemand("standard","queued-after-delete");
  assert.equal(result.status,"requesting_capacity");assert.equal(result.recruitmentBlocked,false);
  assert.equal(value.state.standbyReplacementPending.phase,"recruit");assert.ok(value.state.demandRecruitmentPending);
  assert.equal(value.state.replacementsToday,2);assert.equal(value.state.attempts,2);
  assert.equal(value.writes.filter(row=>row.method==="DELETE").length,1);
  assert.ok(value.events.some(row=>row.event==="worker_removed"&&row.details.provider_confirmed));
 });
});
test("an assigned render vetoes replaying an already-started standby removal",async()=>{
 await fixture(async value=>{
  value.state.standbyReplacementPending={instanceId:123,machineId:456,gpuIds:[789],requestedAt:value.now-60_000,
    phase:"remove",removalMayHaveStarted:true};
  value.jobs=[{id:"assigned",runpod_job_id:"vast:direct:assigned",worker_metadata:{vast_worker:{instance_id:123}}}];
  assert.equal((await resumeVastForDemand("standard","queued")).status,"maintenance");
  assert.equal(value.writes.some(row=>row.method==="DELETE"),false);
 });
});
test("an accepted asynchronous deletion keeps demand waiting until individual absence is confirmed",async()=>{
 await fixture(async value=>{
  Object.assign(value.state,{replacementDay:"2026-10-24",replacementsToday:2,attempts:2,resetAt:value.now+3_600_000,
    standbyReplacementPending:{instanceId:123,machineId:456,gpuIds:[789],requestedAt:value.now-60_000,
      phase:"remove",removalMayHaveStarted:true}});
  assert.equal((await resumeVastForDemand("standard","queued")).status,"maintenance");
  assert.equal(value.state.standbyReplacementPending.phase,"remove");assert.equal(value.state.demandRecruitmentPending,undefined);
  assert.equal(value.events.some(row=>row.event==="worker_removed"),false);
  value.workers=[];
  const confirmed=await resumeVastForDemand("standard","queued");
  assert.equal(confirmed.status,"requesting_capacity");assert.equal(confirmed.recruitmentBlocked,false);
  assert.equal(value.state.replacementsToday,2);assert.equal(value.writes.filter(row=>row.method==="DELETE").length,1);
 },{keepListedAfterDelete:true});
});
test("an already-started standby deletion commits its receipt while provider absence remains uncertain",async()=>{
 await fixture(async value=>{
  const budgetReservation=reserveReplacementBudget(value.state,value.now-60_000,"standby-after-delete");
  value.state.standbyReplacementPending={instanceId:123,machineId:456,gpuIds:[789],requestedAt:value.now-60_000,
    phase:"remove",removalMayHaveStarted:true,budgetReservation};
  assert.equal((await resumeVastForDemand("standard","queued")).status,"maintenance");
  assert.equal(value.state.replacementReservations[budgetReservation.id].status,"committed");
  assert.equal(value.state.replacementsToday,1);assert.equal(value.state.attempts,1);
  assert.equal(value.state.standbyReplacementPending.phase,"remove");
  assert.equal(value.state.demandRecruitmentPending,undefined);
 },{keepListedAfterDelete:true});
});
test("a missing list row retains its reservation until individual disappearance is confirmed",async()=>{
 await fixture(async value=>{
  const budgetReservation=reserveReplacementBudget(value.state,value.now-60_000,"standby-list-missing");
  value.state.standbyReplacementPending={instanceId:123,machineId:456,gpuIds:[789],requestedAt:value.now-60_000,
    phase:"remove",removalMayHaveStarted:true,budgetReservation};
  assert.equal((await resumeVastForDemand("standard","queued")).status,"maintenance");
  assert.equal(value.state.replacementReservations[budgetReservation.id].status,"reserved");
  assert.equal(value.state.demandRecruitmentPending,undefined);
  assert.deepEqual(value.writes,[]);
  value.detail=null;
  assert.equal((await resumeVastForDemand("standard","queued")).status,"requesting_capacity");
  assert.equal(value.state.replacementReservations[budgetReservation.id].status,"committed");
  assert.equal(value.state.standbyReplacementPending.phase,"recruit");
  assert.equal(value.state.replacementsToday,1);
 },{workers:[],detail:worker});
});
test("watchdog retains the pending replacement host and budget window while expiring other exclusions",async()=>{
 await fixture(async value=>{
  Object.assign(value.state,{replacementDay:"2026-10-24",replacementsToday:1,attempts:1,resetAt:value.now-1,
    blocked:{456:value.now-1,999:value.now-1},standbyReplacementPending:{instanceId:123,machineId:456,gpuIds:[789],
      requestedAt:value.now-60_000,phase:"recruit"}});
  await checkVastStartup("standard");
  assert.equal(value.state.attempts,1);assert.ok(value.state.blocked[456]>value.now);
  assert.equal(value.state.blocked[999],undefined);
  assert.match(value.exclusions[0].search_params,/machine_id notin \[456\]/);
 });
});

function matureWake(value,accepted=0) {
 const started=value.now-180_000;
 value.state.demandResumes={123:{firstRequestedAt:started,lastRequestedAt:value.now-60_000,
  attempts:3,accepted,...(accepted?{firstAcceptedAt:started}:{}),failedObservations:2,lastObservedAt:value.now-60_000}};
 return started;
}

test("failed provider state lookups after rejected wakes never authorize deletion",async()=>{
 for(const failure of [{listStatus:429},{listError:new Error("Fixture network outage")}]){
  await fixture(async value=>{
   for(let i=0;i<3;i++){assert.equal((await resumeVastForDemand("standard","job")).status,"resume_failed");value.now+=60_000;}
   const started=value.state.demandResumes[123].firstRequestedAt;
   Object.assign(value,failure);
   await assert.rejects(resumeVastForDemand("standard","job"));
   assert.equal(value.writes.some(row=>row.method==="DELETE"),false);
   assert.equal(value.state.demandPending,undefined);
   assert.equal(value.state.demandResumes[123].firstRequestedAt,started);
   value.listStatus=undefined;value.listError=undefined;
   value.now+=60_000;
   assert.equal((await resumeVastForDemand("standard","job")).status,"replaced");
   assert.equal(value.writes.filter(row=>row.method==="PUT").length,3,"An outage must not reset the wake cycle");
  },{wakeStatus:429});
 }
});

test("current or other live assignments with unknown worker identity veto replacement",async()=>{
 const assignedAt="2026-10-24T11:59:00Z";
 const jobs=[
  {id:"other",status:"running",runpod_job_id:"vast:direct:other",worker_metadata:{vast_worker:null}},
  {id:"other",status:"queued",runpod_job_id:"vast:direct:other",worker_metadata:{vast_worker:null,vast_assigned_at:assignedAt}},
  {id:"job",status:"running",runpod_job_id:"vast:direct:job",worker_metadata:{vast_worker:null}},
  {id:"job",status:"queued",runpod_job_id:"vast:direct:job",worker_metadata:{vast_worker:null,vast_assigned_at:assignedAt}},
  {id:"job",status:"queued",runpod_job_id:"vast:dispatching:job",worker_metadata:{},heartbeat_at:assignedAt},
 ];
 for(const job of jobs){
  await fixture(async value=>{
   matureWake(value);
   const result=await resumeVastForDemand("standard","job");
   assert.equal(result.status,"protected");
   assert.equal(value.writes.some(row=>row.method==="DELETE"),false);
   assert.equal(value.state.demandReplacementBudget.attempts,undefined);
  },{jobs:[job]});
 }
});

test("an assignment to a different known worker does not block safe replacement of the failed worker",async()=>{
 await fixture(async value=>{
  matureWake(value);
  const result=await resumeVastForDemand("standard","job");
  assert.equal(result.status,"replaced");
  assert.equal(value.writes.filter(row=>row.method==="DELETE").length,1);
 },{jobs:[{id:"other",status:"running",runpod_job_id:"vast:direct:other",worker_metadata:{vast_worker:{instance_id:999}}}]});
});

test("an individual running/loading observation vetoes stale stopped listings and releases the unused allowance",async()=>{
 for(const status of ["running","loading"]){
  await fixture(async value=>{
   matureWake(value);
   value.detail={...worker,actual_status:status,cur_state:status,intended_status:"running"};
   assert.equal((await resumeVastForDemand("standard","job")).status,"protected");
   assert.equal(value.writes.some(row=>row.method==="DELETE"),false);
   assert.equal(value.state.demandReplacementBudget.attempts,0);
   assert.equal(value.state.demandPending,undefined);
   const receipts=Object.values(value.state.demandReplacementBudget.replacementReservations);
   assert.equal(receipts.length,1);assert.equal(receipts[0].status,"released");
  });
 }
});

test("a transient final-detail failure permits a later replacement without losing or double-charging allowance",async()=>{
 await fixture(async value=>{
  matureWake(value);
  value.detailStatus=429;
  assert.equal((await resumeVastForDemand("standard","job")).status,"protected");
  assert.equal(value.state.demandReplacementBudget.attempts,0);
  assert.equal(value.writes.some(row=>row.method==="DELETE"),false);
  const checks=value.trace.filter(row=>row==="detail"||row==="exclude-host").length;
  value.detailStatus=undefined;value.now+=59_999;
  assert.equal((await resumeVastForDemand("standard","job")).status,"resume_waiting");
  assert.equal(value.trace.filter(row=>row==="detail"||row==="exclude-host").length,checks,
    "Queue polling must not repeat a failed deletion preflight before its backoff expires");
  value.now+=1;
  assert.equal((await resumeVastForDemand("standard","job")).status,"replaced");
  assert.equal(value.state.demandReplacementBudget.attempts,1);
  assert.equal(value.writes.filter(row=>row.method==="DELETE").length,1);
 });
});

test("demand replacement remains available after the passive daily allowance has been used",async()=>{
 await fixture(async value=>{
  matureWake(value);
  Object.assign(value.state,{replacementDay:"2026-10-24",replacementsToday:2,attempts:2,
   resetAt:value.now+3_600_000,exhaustedUntil:Date.parse("2026-10-25T00:00:00Z")});
  assert.equal((await resumeVastForDemand("standard","job")).status,"replaced");
  assert.equal(value.state.replacementsToday,2);assert.equal(value.state.attempts,2);
  assert.equal(value.state.demandReplacementBudget.attempts,1);
  assert.equal(value.state.demandReplacementBudget.replacementsToday,1);
 });
});

test("active replacement ignores historical hourly exhaustion and leaves passive counters untouched",async()=>{
 await fixture(async value=>{
  matureWake(value);
  value.state.demandReplacementBudget={scope:"demand",replacementDay:"2026-10-24",replacementsToday:20,
   attempts:20,resetAt:value.now+3_600_000,exhaustedUntil:value.now+86_400_000};
  assert.equal((await resumeVastForDemand("standard","job")).status,"replaced");
  assert.equal(value.writes.filter(row=>row.method==="DELETE").length,1);
  assert.equal(value.state.demandReplacementBudget.attempts,21);assert.equal(value.state.replacementsToday,0);
 });
 await fixture(async value=>{
  value.state.demandReplacementBudget={scope:"demand",attempts:20,exhaustedUntil:value.now+86_400_000};
  assert.equal((await resumeVastForDemand("standard","job")).status,"resuming");
  value.workers=[{...worker,actual_status:"running",cur_state:"running",intended_status:"running"}];
  const running=await resumeVastForDemand("standard","job");
  assert.equal(running.status,"already_starting");assert.equal(running.recruitmentBlocked,false);
  value.workers=[];
  assert.equal((await resumeVastForDemand("standard","job")).status,"requesting_capacity");
 });
});

test("accepted asynchronous demand deletion retains one durable charge and waits for individual disappearance",async()=>{
 await fixture(async value=>{
  matureWake(value);
  const started=value.now;
  const first=await resumeVastForDemand("standard","job");
  assert.equal(first.status,"maintenance");assert.equal(first.recruitmentBlocked,true);
  assert.equal(value.state.demandReplacementBudget.attempts,1);
  assert.equal(value.state.demandPending.removalMayHaveStarted,true);
  assert.equal(value.state.demandPending.requestedAt,started);
  assert.equal(value.state.demandRecruitmentPending,undefined);
  assert.equal(value.events.some(row=>row.event==="worker_removed"),false);
  const receipt=value.state.demandPending.budgetReservation;
  assert.equal(value.state.demandReplacementBudget.replacementReservations[receipt.id].status,"committed");
  value.now+=10_000;
  assert.equal((await resumeVastForDemand("standard","job")).status,"maintenance");
  assert.equal(value.writes.filter(row=>row.method==="DELETE").length,1);
  value.workers=[];value.detail=worker;
  assert.equal((await resumeVastForDemand("standard","job")).status,"maintenance");
  assert.equal(value.state.demandRecruitmentPending,undefined);
  assert.equal(value.state.demandReplacementBudget.attempts,1);
  value.detail=null;
  const confirmed=await resumeVastForDemand("standard","job");
  assert.equal(confirmed.recruitmentBlocked,false);
  assert.equal(value.state.demandPending,undefined);
  assert.equal(value.state.demandRecruitmentPending.startedAt,started);
  assert.equal(value.state.demandPreparationStartedAt,started);
  assert.equal(value.writes.filter(row=>row.method==="DELETE").length,1);
  assert.equal(value.state.demandReplacementBudget.attempts,1);
  assert.equal(value.events.filter(row=>row.event==="worker_removed").length,1);
 },{keepListedAfterDelete:true});
});

test("a missing demand-replacement list row with an existing individual contract never recruits",async()=>{
 await fixture(async value=>{
  value.state.demandPending={instanceId:123,machineId:456,requestedAt:value.now-30_000,removalMayHaveStarted:true};
  const result=await resumeVastForDemand("standard","job");
  assert.equal(result.status,"maintenance");assert.equal(result.recruitmentBlocked,true);
  assert.deepEqual(value.writes,[]);assert.equal(value.state.demandRecruitmentPending,undefined);
  assert.equal(value.state.demandPending.instanceId,123);
  value.detail=null;
  const confirmed=await resumeVastForDemand("standard","job");
  assert.equal(confirmed.recruitmentBlocked,false);
  assert.equal(value.state.demandPreparationStartedAt,value.now-30_000);
  assert.equal(value.state.demandReplacementBudget.attempts,undefined,"A legacy already-charged intent is not charged again");
 },{workers:[],detail:worker});
});

test("a delayed removal replay cannot extend its original preparation deadline",async()=>{
 await fixture(async value=>{
  const started=value.now-90*60_000;
  value.state.demandPending={instanceId:123,machineId:456,requestedAt:started,removalMayHaveStarted:true};
  const result=await resumeVastForDemand("standard","job");
  assert.equal(result.recruitmentBlocked,true);
  assert.equal(value.state.demandPreparationStartedAt,started);
  assert.equal(value.state.demandRecruitmentPending.startedAt,started);
 },{workers:[],detail:null});
});

test("a lost DELETE response replays the saved intent without charging or deleting twice",async()=>{
 await fixture(async value=>{
  matureWake(value);
  await assert.rejects(resumeVastForDemand("standard","job"),/Fixture DELETE response lost/);
  assert.equal(value.state.demandPending.removalMayHaveStarted,true);
  assert.equal(value.state.demandReplacementBudget.attempts,1);
  assert.equal(value.state.demandRecruitmentPending,undefined);
  assert.equal(value.writes.filter(row=>row.method==="DELETE").length,1);
  value.deleteError=undefined;
  const recovered=await resumeVastForDemand("standard","job");
  assert.equal(recovered.recruitmentBlocked,false);
  assert.equal(value.state.demandPending,undefined);
  assert.equal(value.state.demandReplacementBudget.attempts,1);
  assert.equal(value.writes.filter(row=>row.method==="DELETE").length,1);
  assert.equal(value.events.filter(row=>row.event==="worker_removed").length,1);
 },{deleteError:new Error("Fixture DELETE response lost")});
});

test("a late assignment to the caller after the deletion marker still vetoes provider DELETE",async()=>{
 await fixture(async value=>{
  matureWake(value);
  value.onJobs=(current,url)=>{
   if(current.state.demandPending?.removalMayHaveStarted&&url.searchParams.has("id"))
    current.caller={id:"job",status:"running",runpod_job_id:"vast:direct:job",worker_metadata:{vast_worker:null},heartbeat_at:new Date(current.now).toISOString()};
  };
  assert.equal((await resumeVastForDemand("standard","job")).status,"protected");
  assert.equal(value.writes.some(row=>row.method==="DELETE"),false);
  assert.equal(value.state.demandPending,undefined);
  assert.equal(value.state.demandReplacementBudget.attempts,0);
 });
});

test("a host-filter rate limit before DELETE backs off durably without another reservation",async()=>{
 await fixture(async value=>{
  matureWake(value);value.exclusionStatus=429;
  await assert.rejects(resumeVastForDemand("standard","job"),/429/);
  const receipt=value.state.demandPending.budgetReservation.id;
  assert.equal(value.state.demandReplacementBudget.attempts,1);
  assert.equal(value.writes.some(row=>row.method==="DELETE"),false);
  value.exclusionStatus=undefined;value.now+=59_999;
  assert.equal((await resumeVastForDemand("standard","job")).status,"maintenance");
  assert.equal(value.exclusions.length,1);
  assert.equal(value.state.demandPending.budgetReservation.id,receipt);
  value.now+=1;
  assert.equal((await resumeVastForDemand("standard","job")).status,"replaced");
  assert.equal(value.state.demandReplacementBudget.attempts,1);
  assert.equal(value.writes.filter(row=>row.method==="DELETE").length,1);
 });
});

test("pending demand removal accepts only a structured individual not-found response",async()=>{
 for(const confirmed of [true,false])await fixture(async value=>{
  value.state.demandReplacementBudget={scope:"demand"};
  const receipt=reserveReplacementBudget(value.state.demandReplacementBudget,value.now-60_000,"pending-not-found");
  value.state.demandPending={instanceId:123,machineId:456,requestedAt:value.now-60_000,
   budgetReservation:receipt,removalMayHaveStarted:true};
  value.detailStatus=404;
  value.detailResponse=confirmed?{error:"instance_not_found",success:false}:{detail:"not found"};
  const result=await resumeVastForDemand("standard","job");
  assert.equal(result.status,confirmed?"gone":"maintenance");
  assert.equal(value.state.demandReplacementBudget.attempts,1);
  assert.equal(value.writes.some(row=>row.method==="DELETE"),false);
  assert.equal(!!value.state.demandRecruitmentPending,confirmed);
  assert.equal(value.state.demandReplacementBudget.replacementReservations[receipt.id].status,confirmed?"committed":"reserved");
 },{workers:[]});
});

test("confirmed disappearance does not bypass a failed host-filter write's backoff",async()=>{
 await fixture(async value=>{
  value.state.demandReplacementBudget={scope:"demand"};
  const receipt=reserveReplacementBudget(value.state.demandReplacementBudget,value.now,"missing-host-retry");
  value.state.demandPending={instanceId:123,machineId:456,requestedAt:value.now,budgetReservation:receipt};
  value.exclusionStatus=429;
  await assert.rejects(resumeVastForDemand("standard","job"),/429/);
  value.now+=59_999;value.exclusionStatus=undefined;
  assert.equal((await resumeVastForDemand("standard","job")).status,"maintenance");
  assert.equal(value.exclusions.length,1);assert.equal(value.state.demandRecruitmentPending,undefined);
  value.now+=1;
  assert.equal((await resumeVastForDemand("standard","job")).status,"gone");
  assert.equal(value.exclusions.length,2);assert.equal(value.state.demandReplacementBudget.attempts,1);
  assert.equal(value.writes.some(row=>row.method==="DELETE"),false);
 },{workers:[]});
});

test("a missing wake target cannot become fresh recruitment without individual disappearance proof",async()=>{
 await fixture(async value=>{
  matureWake(value);value.detail=worker;
  assert.equal((await resumeVastForDemand("standard","job")).status,"maintenance");
  assert.ok(value.state.demandResumes[123]);assert.equal(value.state.demandRecruitmentPending,undefined);
  assert.deepEqual(value.writes,[]);
  value.detail=null;
  assert.equal((await resumeVastForDemand("standard","job")).status,"requesting_capacity");
  assert.equal(value.state.demandResumes[123],undefined);
 },{workers:[]});
});
