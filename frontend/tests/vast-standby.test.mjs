import test from 'node:test';
import assert from 'node:assert/strict';
import {ensureVastStandbyCapacity, setVastStandbyPreparation, parkVastWorkers, removeVastStandby, vastStandbyEnabled} from '../src/lib/server/vast-render.ts';

test('standby floor survives routing configuration and idle cleanup; foreign workers are protected', async () => {
 process.env.NEXT_PUBLIC_SUPABASE_URL='https://standby-test.supabase.co';
 process.env.SUPABASE_SERVICE_KEY='test-only';
  const original = globalThis.fetch, previous = {...process.env};
  Object.assign(process.env, {VASTAI_API_KEY:'test', VAST_STANDBY_MODE:'enabled', VAST_STANDBY_ENABLED:'true', VAST_INT8_ENDPOINT_ID:'38350', VAST_INT8_ENDPOINT_NAME:'clipweave-minimax-h3'});
  delete process.env.VAST_BF16_ENDPOINT_ID; delete process.env.VAST_BF16_ENDPOINT_NAME;
  let workers=[], writes=[];
  globalThis.fetch=async(url, options)=>{
    if(String(url).includes('standby-test.supabase.co'))return Response.json({});
    const path=new URL(url).pathname;
    if(options.method==='GET') {
      if(path==='/api/v0/volumes')return Response.json({volumes:[]});
      if(path.includes('/instances/'))return Response.json({instances:workers});
      if(path.includes('/autojobs/'))return Response.json({results:[]});
      if(path.includes('/endptjobs/'))return Response.json({result:{api_key:'test',endpoint_state:'active',max_workers:0,cold_workers:0}});
    }
    writes.push({path,method:options.method,body:options.body?JSON.parse(options.body):null});
    return Response.json({success:true});
  };
  try {
    assert.equal(vastStandbyEnabled('standard'),true);
    assert.equal(vastStandbyEnabled('enhanced'),false);
    await ensureVastStandbyCapacity();
    assert.equal(writes[0].body.cold_workers,1);
    assert.equal(writes[0].body.max_workers,1);
    assert.equal(writes[0].body.min_load,0);
    assert.equal(writes[0].body.endpoint_state,undefined);
    writes=[];
    await setVastStandbyPreparation(true);
    assert.equal(writes[0].body.min_load,0,'Unfinished preparation cannot leave a permanent paid floor');
    assert.equal(writes[0].body.inactivity_timeout,5400,'Preparation stops within 90 minutes if cron is unavailable');
    assert.equal(writes[0].body.cold_workers,1);
    assert.equal(writes[0].body.endpoint_state,undefined,'Never redundantly activate an endpoint');
    await setVastStandbyPreparation(false);
    assert.equal(writes[1].body.min_load,0,'Ready workers may sleep');
    writes=[];
    assert.deepEqual(await parkVastWorkers(),[]);
    assert.equal(writes.length,0);
    workers=[{id:123,label:'foreign:38350:1',actual_status:'stopped'}];
    assert.equal(await removeVastStandby(123),'gone');
    assert.equal(writes.length,0);
    workers=[{id:123,label:'clipweave-minimax-h3:38350:1',actual_status:'loading'}];
    assert.equal(await removeVastStandby(123),'protected');
    assert.equal(writes.length,0);
    workers[0].actual_status='running';
    assert.equal(await removeVastStandby(123),'protected');
    assert.equal(writes.length,0);
    workers[0].actual_status='stopped';
    assert.equal(await removeVastStandby(123),'removed');
    assert.equal(writes[0].method,'DELETE');
    process.env.VAST_STANDBY_ENABLED='false';
    assert.equal(vastStandbyEnabled(),false);
  } finally {
    globalThis.fetch=original;
    for(const key of Object.keys(process.env))if(!(key in previous))delete process.env[key];
    Object.assign(process.env,previous);
  }
});
