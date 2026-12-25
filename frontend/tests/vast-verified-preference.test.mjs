import test from 'node:test';
import assert from 'node:assert/strict';
import { routeVastWorker } from '../src/lib/server/vast-render.ts';

test('Standard recruitment ranks verification before price and preserves active workers and price caps', async () => {
  const originalFetch=globalThis.fetch, originalNow=Date.now;
  const saved={...process.env};
  Object.assign(process.env,{ VAST_REQUIRE_MODEL_VOLUME: "false",VASTAI_API_KEY:'test',CLIPWEAVE_WORKER_AUTH:'false'});
  let now=1_000_000, offers=[{id:3,machine_id:303,dph_total:0.20,verified:false},{id:4,machine_id:404,dph_total:0.24,verified:true}], active=false, query={verified:{eq:true},gpu_ram:{gte:24000},dph_total:{lte:0.30}}, updates=[];
  Date.now=()=>now;
  globalThis.fetch=async (url, options) => {
    const u=String(url);
    if(u.includes('.supabase.co/'))return Response.json(options.method==='POST'?{}:[]);
    if(u.includes('/endptjobs/'))assert.ok(updates.length > 0, 'Select an offer before waking recruitment');
    if(u.includes('/endptjobs/'))return Response.json({result:{api_key:'test',max_workers:1}});
    if(u.includes('/instances/'))return Response.json({instances:active?[{id:123,label:'clipweave-minimax-h3:38350:48221',actual_status:'loading',intended_status:'running'}]:[]});
    if(u.includes('/bundles/')){const search=JSON.parse(new URL(u).searchParams.get('q'));assert.equal(search.machine_id?.eq,undefined);assert.equal(search.machine_id?.in,undefined);assert.equal(search.verified,undefined);return Response.json({offers});}
    if(u.includes('/autojobs/48221/')){const body=JSON.parse(options.body);updates.push(body.search_params);assert.match(body.search_params,/gpu_ram >= 24/);assert.match(body.search_params,/dph_total <= 0.3/);query.verified=body.search_params.includes("verified in")?{in:[true,false]}:{eq:body.search_params.includes("verified = false")?false:true};query.machine_id=body.search_params.includes("machine_id in")?{in:[101,202]}:{eq:Number(body.search_params.match(/machine_id = (\d+)/)?.[1])};return Response.json({success:true});}
    if(u.includes('/autojobs/'))return Response.json({results:[{id:48221,endpoint_id:38350,search_query:query}]});
    return Response.json({request_idx:1});
  };
  try {
    await routeVastWorker('standard',0);assert.match(updates[0],/verified = true/);assert.match(updates[0],/machine_id = 404/);
    now+=61_000;offers=[{id:1,machine_id:101,dph_total:0.29,verified:false},{id:2,machine_id:202,dph_total:0.25,verified:true}];await routeVastWorker('standard',1);assert.match(updates[1],/verified = true/);assert.match(updates[1],/machine_id = 202/);
    now+=61_000;active=true;offers=[];await routeVastWorker('standard',1);assert.equal(updates.length,2);
    now+=61_000;offers=[{id:1,machine_id:101,dph_total:0.29,verified:false},{id:2,machine_id:202,dph_total:0.25,verified:true},{id:3,machine_id:999,dph_total:0.31,verified:true}];await routeVastWorker("standard",1);assert.match(updates[2],/machine_id in \[202,101\]/);assert.match(updates[2],/verified in \[true,false\]/);assert.doesNotMatch(updates[2],/999/);
  }finally{globalThis.fetch=originalFetch;Date.now=originalNow;for(const k of ['VASTAI_API_KEY','CLIPWEAVE_WORKER_AUTH','VAST_REQUIRE_MODEL_VOLUME']){if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k];}}
});
