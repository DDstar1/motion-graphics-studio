import test from 'node:test';
import assert from 'node:assert/strict';
import {replaceLoadingVastWorker,updateStartupHostExclusions} from '../src/lib/server/vast-render.ts';

test('replacement protects workers that became running; exclusions preserve filters and expire',async()=>{
 process.env.NEXT_PUBLIC_SUPABASE_URL='https://standby-test.supabase.co';
 process.env.SUPABASE_SERVICE_KEY='test-only';
 const original=globalThis.fetch,oldKey=process.env.VASTAI_API_KEY;
 process.env.VASTAI_API_KEY='test';
 let state='running',writes=[];
 const group={id:48221,endpoint_id:48853,template_id:755350,template_hash:'hash',gpu_ram:24,
  search_query:{gpu_ram:{gte:24000},dph_total:{lte:'0.30'},machine_id:{eq:135476,notin:[99]}}};
 globalThis.fetch=async(url,options)=>{
  if(String(url).includes('standby-test.supabase.co'))return Response.json({});
  if(options.method==='GET'){const worker={id:123,label:'clipweave-minimax-h3:48853:48221',actual_status:state};return Response.json(String(url).includes('/instances/123/')?{instances:worker}:String(url).includes('/instances/')?{instances:[worker]}:{results:[group]});}
  writes.push({url:String(url),method:options.method,body:options.body?JSON.parse(options.body):null});
  return Response.json({success:true});
 };
 try{
  assert.equal(await replaceLoadingVastWorker('standard',123),'protected');
  assert.equal(writes.length,0);
  state='loading';
  assert.equal(await replaceLoadingVastWorker('standard',123),'replaced');
  assert.equal(writes[0].method,'DELETE');
  writes=[];
  await updateStartupHostExclusions('standard',[135476],[]);
  assert.match(writes[0].body.search_params,/machine_id notin \[99,135476\]/);
  assert.doesNotMatch(writes[0].body.search_params,/machine_id = 135476/);
  assert.match(writes[0].body.search_params,/dph_total <= "0.30"/);
  assert.match(writes[0].body.search_params,/gpu_ram >= 24/);
  group.search_query.machine_id.notin=[99,135476];writes=[];
  await updateStartupHostExclusions('standard',[],[135476]);
  assert.match(writes[0].body.search_params,/machine_id notin \[99\]/);
  writes=[];
  await replaceLoadingVastWorker('standard',123,true);
  assert.equal(writes[0].body.max_workers,0);
  assert.equal(writes[1].method,'DELETE');
 }finally{
  globalThis.fetch=original;
  if(oldKey===undefined)delete process.env.VASTAI_API_KEY;else process.env.VASTAI_API_KEY=oldKey;
 }
});
