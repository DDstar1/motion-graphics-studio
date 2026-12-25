import test from "node:test";
import assert from "node:assert/strict";
import { vastStartupWorkers } from "../src/lib/server/vast-render.ts";

test("owned instance enumeration follows all cursors before filtering the endpoint",async()=>{
 const original=globalThis.fetch,key=process.env.VASTAI_API_KEY;process.env.VASTAI_API_KEY="test-only";
 const seen=[];
 globalThis.fetch=async raw=>{
  const url=new URL(raw);seen.push(url);
  assert.equal(url.searchParams.get("limit"),"25");
  return Response.json(url.searchParams.get("after_token") ?
   {instances:[{id:3,label:"clipweave-minimax-h3:38350:123",actual_status:"stopped"}],next_token:null,total_instances:3,instances_found:1}:
   {instances:[{id:1,label:"other"},{id:2,label:"other"}],next_token:"page-two",total_instances:3,instances_found:2});
 };
 try{
  assert.deepEqual((await vastStartupWorkers("standard")).map(row=>row.id),[3]);
  assert.equal(seen.length,2);assert.equal(seen[1].searchParams.get("after_token"),"page-two");
 }finally{globalThis.fetch=original;if(key===undefined)delete process.env.VASTAI_API_KEY;else process.env.VASTAI_API_KEY=key;}
});
test("malformed, truncated and repeated instance pages fail closed instead of appearing empty",async()=>{
 const original=globalThis.fetch,key=process.env.VASTAI_API_KEY;process.env.VASTAI_API_KEY="test-only";
 try{
  for(const body of [{},{instances:{}},{instances:[],next_token:null,total_instances:2},
    {instances:Array.from({length:25},(_,i)=>({id:i+1}))},{instances:[],next_token:"repeat"}]){
   globalThis.fetch=async()=>Response.json(body);
   await assert.rejects(vastStartupWorkers("standard"),/Vast instance/);
  }
 }finally{globalThis.fetch=original;if(key===undefined)delete process.env.VASTAI_API_KEY;else process.env.VASTAI_API_KEY=key;}
});
