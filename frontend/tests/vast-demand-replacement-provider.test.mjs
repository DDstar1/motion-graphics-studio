import test from "node:test";
import assert from "node:assert/strict";
import { replaceFailedVastResume, resumeStoppedVastWorker } from "../src/lib/server/vast-render.ts";

const worker={id:123,machine_id:456,label:"clipweave-minimax-h3:38350:48221",
  actual_status:"stopped",intended_status:"running",cur_state:"scheduling"};

async function fixture(run,overrides={}) {
 const previous={...process.env},originalFetch=globalThis.fetch;
 const value={workers:[worker],events:[],writes:[],trace:[],listReads:0,detailReads:0,...overrides};
 Object.assign(process.env,{VASTAI_API_KEY:"test-only",NEXT_PUBLIC_SUPABASE_URL:"https://demand-provider-test.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY:"test-only",SUPABASE_SERVICE_KEY:"test-only",
  VAST_INT8_ENDPOINT_ID:"38350",VAST_INT8_ENDPOINT_NAME:"clipweave-minimax-h3"});
 globalThis.fetch=async(url,options={})=>{
  const target=new URL(url),method=options.method??"GET",body=options.body?JSON.parse(options.body):null;
  if(target.pathname.endsWith("/comfyTR_vast_worker_events")) {
   value.events.push(body);value.trace.push(body.event);value.onAudit?.(value);return Response.json({});
  }
  if(target.pathname==="/api/v1/instances/") {
   value.listReads+=1;value.trace.push("list");value.onList?.(value);
   return Response.json({instances:value.workers,total_instances:value.workers.length,next_token:null});
  }
  if(target.pathname==="/api/v0/instances/123/"&&method==="GET") {
   value.detailReads+=1;value.trace.push("detail");value.onDetail?.(value);
   if(value.detailStatus)return Response.json({error:"unavailable"},{status:value.detailStatus});
   if(Object.hasOwn(value,"detailResponse"))return Response.json(value.detailResponse);
   return Response.json({instances:Object.hasOwn(value,"detail")?value.detail:value.workers.find(row=>row.id===123)??null});
  }
  if(target.pathname==="/api/v0/instances/123/"&&["PUT","DELETE"].includes(method)) {
   value.writes.push({method,body});value.trace.push(method);
   return Response.json({success:!value.reject,msg:value.reject?"private provider diagnostic":undefined});
  }
  throw new Error(`Unexpected request ${method} ${target.pathname}`);
 };
 try{await run(value);}finally{
  globalThis.fetch=originalFetch;
  for(const key of Object.keys(process.env))if(!(key in previous))delete process.env[key];
  Object.assign(process.env,previous);
 }
}

test("demand removal confirms stopped identity in both lists and the individual contract before its durable marker",async()=>{
 await fixture(async value=>{
  let persisted=false,checks=0;
  const result=await replaceFailedVastResume("standard",123,async()=>{
   checks+=1;value.trace.push("allowed");return true;
  },async()=>{persisted=true;value.trace.push("persisted");});
  assert.equal(result,"replaced");assert.equal(persisted,true);
  assert.equal(value.listReads,2);assert.equal(value.detailReads,1);assert.equal(checks,3);
  assert.deepEqual(value.writes,[{method:"DELETE",body:null}]);
  assert.ok(value.trace.indexOf("detail")<value.trace.indexOf("persisted"));
  assert.ok(value.trace.indexOf("persisted")<value.trace.indexOf("DELETE"));
  assert.equal(value.trace[value.trace.indexOf("DELETE")-1],"allowed");
  assert.equal(value.events.at(-1).event,"worker_removal_requested");
  assert.equal(value.events.some(event=>["worker_removed","startup_worker_removed"].includes(event.event)),false,
   "DELETE acceptance cannot claim that the retained contract is already gone");
 });
});

test("an individually running, loading, unknown or mismatched contract vetoes a stale stopped listing",async()=>{
 for(const detail of [
  {...worker,actual_status:"running"},{...worker,actual_status:"loading"},{...worker,actual_status:"creating"},
  {...worker,actual_status:"unknown"},{...worker,cur_state:"running"},{...worker,cur_state:"loading"},
  {...worker,cur_state:"unknown"},{...worker,id:999},{...worker,machine_id:999},
  {...worker,label:"another-pool:38350:48221"},{},[],
 ])await fixture(async value=>{
  let marked=false;
  assert.equal(await replaceFailedVastResume("standard",123,async()=>true,async()=>{marked=true;}),"protected");
  assert.deepEqual(value.writes,[]);assert.equal(marked,false);
 },{detail});
 for(const detailStatus of [429,503])await fixture(async value=>{
  assert.equal(await replaceFailedVastResume("standard",123,async()=>true),"protected");
  assert.deepEqual(value.writes,[]);
 },{detailStatus});
});

test("a worker that starts or changes identity during audit is protected before the individual lookup",async()=>{
 for(const latest of [{...worker,actual_status:"running"},{...worker,cur_state:"loading"},{...worker,machine_id:999}])
  await fixture(async value=>{
   value.onAudit=current=>{current.workers=[latest];};
   assert.equal(await replaceFailedVastResume("standard",123,async()=>true),"protected");
   assert.deepEqual(value.writes,[]);assert.equal(value.detailReads,0);
  });
});

test("a failed durable marker or late admission veto cannot send DELETE",async()=>{
 await fixture(async value=>{
  await assert.rejects(replaceFailedVastResume("standard",123,async()=>true,async()=>{
   throw new Error("durable marker failed");
  }),/durable marker failed/);
  assert.deepEqual(value.writes,[]);
 });
 await fixture(async value=>{
  let checks=0,marked=false;
  assert.equal(await replaceFailedVastResume("standard",123,async()=>++checks<3,async()=>{marked=true;}),"protected");
  assert.equal(marked,true);assert.deepEqual(value.writes,[]);
 });
});

test("missing listing rows require explicit individual disappearance and never authorize a DELETE",async()=>{
 await fixture(async value=>{
  assert.equal(await replaceFailedVastResume("standard",123,async()=>true),"protected");
  assert.deepEqual(value.writes,[]);assert.equal(value.detailReads,1);
 },{workers:[],detail:worker});
 await fixture(async value=>{
  value.onAudit=current=>{current.workers=[];};
  assert.equal(await replaceFailedVastResume("standard",123,async()=>true),"protected");
  assert.deepEqual(value.writes,[]);assert.equal(value.detailReads,1);
 },{detail:worker});
 for(const detailResponse of [{instances:null},{success:true,instances:null}])
  await fixture(async value=>{
   assert.equal(await replaceFailedVastResume("standard",123,async()=>true),"gone");
   assert.deepEqual(value.writes,[]);
  },{workers:[],detailResponse});
 for(const detailResponse of [{instances:null,error:"unavailable"},{success:false,instances:null},
  {success:null,instances:null},{instances:[]}])
  await fixture(async value=>{
   assert.equal(await replaceFailedVastResume("standard",123,async()=>true),"protected");
   assert.deepEqual(value.writes,[]);
  },{workers:[],detailResponse});
});

test("provider rejection never logs removal acceptance or exposes its response body",async()=>{
 await fixture(async value=>{
  await assert.rejects(replaceFailedVastResume("standard",123,async()=>true),error=>
   error.message==="Vast could not remove the unresumable GPU.");
  assert.equal(value.events.some(event=>event.event==="worker_removal_requested"),false);
  assert.equal(JSON.stringify(value.events).includes("private provider diagnostic"),false);
 },{reject:true});
});

test("wake preserves requested-running scheduling but cannot target a stale active or unknown row",async()=>{
 await fixture(async value=>{
  assert.equal(await resumeStoppedVastWorker("standard",123,async()=>true),"resuming");
  assert.deepEqual(value.writes,[{method:"PUT",body:{state:"running"}}]);
 });
 for(const changed of [{...worker,actual_status:"running"},{...worker,cur_state:"running"},
  {...worker,cur_state:"loading"},{...worker,actual_status:"unknown"},{...worker,machine_id:null}])
  await fixture(async value=>{
   assert.equal(await resumeStoppedVastWorker("standard",123,async()=>true),"protected");
   assert.deepEqual(value.writes,[]);
  },{workers:[changed]});
});
