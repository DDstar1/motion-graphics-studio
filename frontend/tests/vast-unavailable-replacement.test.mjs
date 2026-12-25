import test from "node:test";
import assert from "node:assert/strict";
import { replaceUnavailableVastStandby } from "../src/lib/server/vast-render.ts";

const identity={instanceId:123,machineId:456,gpuIds:[789],binding:"own_rental_overlap",accountScope:"same_account"};
const worker={id:123,machine_id:456,num_gpus:1,gpu_ids:null,label:"clipweave-minimax-h3:38350:48221",
  actual_status:"stopped",intended_status:"stopped",cur_state:"stopped"};
async function fixture(run,overrides={}) {
 const saved={...process.env},original=globalThis.fetch;
 const value={workers:[worker],events:[],writes:[],trace:[],reads:0,...overrides};
 Object.assign(process.env,{VASTAI_API_KEY:"test-only",NEXT_PUBLIC_SUPABASE_URL:"https://replacement-test.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY:"test-only",VAST_INT8_ENDPOINT_ID:"38350",VAST_INT8_ENDPOINT_NAME:"clipweave-minimax-h3"});
 globalThis.fetch=async(url,options={})=>{
  const path=new URL(url).pathname,method=options.method??"GET",body=options.body?JSON.parse(options.body):null;
  if(path.endsWith("/comfyTR_vast_worker_events")) {
   value.events.push(body);value.trace.push(body.event);value.onAudit?.(value);return Response.json({});
  }
  if(path==="/api/v1/instances/") {
   value.reads+=1;value.onList?.(value);
   return Response.json({instances:value.workers,total_instances:value.workers.length,next_token:null});
  }
  if(path==="/api/v0/instances/123/"&&method==="DELETE") {
   value.writes.push({path,method});value.trace.push("DELETE");return Response.json({success:!value.reject});
  }
  if(path==="/api/v0/instances/123/"&&method==="GET") {
   value.onDetail?.(value);
   if(value.detailStatus)return Response.json({error:"unavailable"},{status:value.detailStatus});
   return Response.json({instances:value.detail??value.workers.find(row=>row.id===123)??null});
  }
  throw new Error(`Unexpected request ${method} ${path}`);
 };
 try{await run(value);}finally{
  globalThis.fetch=original;
  for(const key of Object.keys(process.env))if(!(key in saved))delete process.env[key];
  Object.assign(process.env,saved);
 }
}
test("unavailable standby deletion requires stopped ownership, fresh reads and repeated admission checks",async()=>{
 await fixture(async value=>{
  let checks=0;
  assert.equal(await replaceUnavailableVastStandby(123,async()=>{checks++;value.trace.push("allowed");return true;},identity),"removed");
  assert.equal(value.reads,2);assert.equal(checks,3);assert.equal(value.writes.length,1);
  assert.ok(value.trace.indexOf("worker_removal_intent")<value.trace.indexOf("DELETE"));
  assert.equal(value.trace[value.trace.indexOf("DELETE")-1],"allowed");
  assert.equal(value.events.at(-1).details.purpose,"unavailable_gpu");
  assert.equal(value.events.at(-1).event,"worker_removal_requested");
  assert.equal(value.events.some(event=>event.event==="worker_removed"),false,"DELETE acceptance cannot prove contract disappearance");
 });
});
test("a worker that wakes after audit is protected even if authenticated health might be idle",async()=>{
 await fixture(async value=>{
  value.onAudit=current=>{current.workers=[{...worker,actual_status:"running",intended_status:"running",cur_state:"running"}];};
  assert.equal(await replaceUnavailableVastStandby(123,async()=>true,identity),"protected");
  assert.deepEqual(value.writes,[]);
 });
});
test("a stale stopped list cannot authorize deletion when the individual worker is running or ambiguous",async()=>{
 for(const detail of [
  {...worker,actual_status:"running",intended_status:"running",cur_state:"running"},
  {...worker,machine_id:999},{...worker,id:999},{...worker,gpu_ids:[999]},
  {...worker,intended_status:"running"},{...worker,label:"another-pool:38350:48221"},
  {},[],
 ])await fixture(async value=>{
  assert.equal(await replaceUnavailableVastStandby(123,async()=>true,identity),"protected");
  assert.deepEqual(value.writes,[]);
 },{detail});
 await fixture(async value=>{
  assert.equal(await replaceUnavailableVastStandby(123,async()=>true,identity),"protected");
  assert.deepEqual(value.writes,[]);
 },{detailStatus:503});
});
test("waking, unknown, loading and foreign-contract workers cannot be removed",async()=>{
 for(const changed of [
  {...worker,actual_status:"loading"},{...worker,intended_status:"running"},{...worker,intended_status:undefined},
  {...worker,cur_state:"scheduling"},{...worker,label:"another-pool:38350:48221"},
  {...worker,machine_id:999},{...worker,gpu_ids:[999]},{...worker,num_gpus:2},
 ])await fixture(async value=>{
  assert.equal(await replaceUnavailableVastStandby(123,async()=>true,identity),changed.label.startsWith("another")?"gone":"protected");
  assert.deepEqual(value.writes,[]);
 },{workers:[changed]});
});
test("late lease or exact-market veto stops deletion after the removal audit",async()=>{
 await fixture(async value=>{
  let checks=0;
  assert.equal(await replaceUnavailableVastStandby(123,async()=>++checks<3,identity),"protected");
  assert.equal(value.events[0].event,"worker_removal_intent");assert.deepEqual(value.writes,[]);
 });
});
test("the pre-DELETE decision hook is durable before mutation and is followed by a fresh admission check",async()=>{
 await fixture(async value=>{
  let persisted=false,checks=0;
  assert.equal(await replaceUnavailableVastStandby(123,async()=>{checks++;return true;},identity,
    async()=>{persisted=true;value.trace.push("decision_saved");}),"removed");
  assert.equal(persisted,true);assert.equal(checks,4);
  assert.ok(value.trace.indexOf("decision_saved")<value.trace.indexOf("DELETE"));
 });
 await fixture(async value=>{
  let persisted=false,checks=0;
  assert.equal(await replaceUnavailableVastStandby(123,async()=>++checks<4,identity,
    async()=>{persisted=true;}),"protected");
  assert.equal(persisted,true);assert.deepEqual(value.writes,[]);
 });
});
test("disappearance on final lookup is idempotent and provider rejection cannot log success",async()=>{
 await fixture(async value=>{
  value.onAudit=current=>{current.workers=[];};
  assert.equal(await replaceUnavailableVastStandby(123,async()=>true,identity),"gone");
  assert.deepEqual(value.writes,[]);
 });
 await fixture(async value=>{
  await assert.rejects(replaceUnavailableVastStandby(123,async()=>true,identity),/could not remove/);
  assert.equal(value.events.some(event=>event.event==="worker_removal_requested"),false);
 },{reject:true});
});
