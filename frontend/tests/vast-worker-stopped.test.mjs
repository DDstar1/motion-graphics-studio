import test from 'node:test';
import assert from 'node:assert/strict';
import {assignedVastWorkerStopped} from '../src/lib/server/vast-render.ts';
test('individually confirmed stopped workers are detected; transient lookup failures are not a stopped result',async()=>{
 const original=globalThis.fetch, saved=process.env.VASTAI_API_KEY;process.env.VASTAI_API_KEY='test';
 try{
  for(const state of ['running','loading','offline','exited','stopped','destroyed']){
   globalThis.fetch=async(url)=>Response.json({instances:String(url).includes('/instances/123/')?{id:123,actual_status:state}:[{id:123,actual_status:state}]});
   assert.equal(await assignedVastWorkerStopped(123),['exited','stopped','destroyed'].includes(state));
  }
  globalThis.fetch=async()=>Response.json({instances:[]});assert.equal(await assignedVastWorkerStopped(123),false);
  globalThis.fetch=async()=>Response.json({});await assert.rejects(assignedVastWorkerStopped(123));
  globalThis.fetch=async()=>new Response('',{status:503});await assert.rejects(assignedVastWorkerStopped(123));
 }finally{globalThis.fetch=original;if(saved===undefined)delete process.env.VASTAI_API_KEY;else process.env.VASTAI_API_KEY=saved;}
});
