import test from "node:test";
import assert from "node:assert/strict";
import { recoverVastCapacity } from "../src/lib/server/vast-render.ts";
test("capacity recovery resumes one stopped worker and preserves active workers",async()=>{
 process.env.VAST_STANDBY_ENABLED="false";
 const original=globalThis.fetch, previous=process.env.VASTAI_API_KEY, previousStorage=process.env.VAST_REQUIRE_MODEL_VOLUME;
 process.env.VAST_REQUIRE_MODEL_VOLUME="false";
 process.env.VASTAI_API_KEY="test-only";
 let workers=[], writes=[];
 globalThis.fetch=async(url,options)=>{
  if(options.method==="GET") return Response.json(String(url).includes('/endptjobs/')
    ? {result:{api_key:'test',endpoint_state:'active',max_workers:1,cold_workers:0,inactivity_timeout:900}}
    : {instances:workers});
  writes.push({url:String(url),body:JSON.parse(options.body)});
  return Response.json({success:true});
 };
 try{
  const worker={id:123,label:"clipweave-minimax-h3:38350:48221",actual_status:"exited",intended_status:"stopped",rentable:true};
  workers=[worker];
  assert.equal(await recoverVastCapacity("standard"),"resuming");
  assert.equal(writes.length,1);
  assert.deepEqual(writes[0].body,{state:"running"});
  assert.match(writes[0].url,/instances\/123\//);
  workers=[{...worker,intended_status:"running"}];writes=[];
  assert.equal(await recoverVastCapacity("standard"),"already_starting");assert.equal(writes.length,0);
  workers=[{...worker,label:"another-pool:999:1"}];writes=[];
  assert.equal(await recoverVastCapacity("standard"),"requesting_capacity");
  assert.match(writes[0].url,/endptjobs\/38350\//);
  assert.equal(writes[0].body.max_workers,1);
  assert.equal(writes[0].body.cold_workers,0);
  assert.equal(writes[0].body.endpoint_state,undefined);
 }finally{
  globalThis.fetch=original;
  if(previousStorage===undefined)delete process.env.VAST_REQUIRE_MODEL_VOLUME;else process.env.VAST_REQUIRE_MODEL_VOLUME=previousStorage;
  if(previous===undefined)delete process.env.VASTAI_API_KEY;else process.env.VASTAI_API_KEY=previous;
 }
});
