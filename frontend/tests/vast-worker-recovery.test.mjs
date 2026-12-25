import test from 'node:test';
import assert from 'node:assert/strict';
import { recoverVastWorkers, orphanedVastWorkerDecision } from '../src/lib/server/vast-worker-recovery.ts';

const jobId='11111111-1111-4111-8111-111111111111', attempt='22222222-2222-4222-8222-222222222222';
const worker={id:501,machine_id:7,label:'clipweave-minimax-h3:38350:managed-temporary:120:abcd1234',actual_status:'running',public_ipaddr:'worker.test',ports:{'18290/tcp':[{HostPort:'443'}]}};
const failed={id:jobId,status:'failed',attempt_id:null,render_profile:'standard',worker_metadata:{vast_worker:{instance_id:501,machine_id:7}}};
const health={ready:false,busy:true,active_job_ids:[jobId],profile:'standard',protocol:2};
const intent={instance_id:501,machine_id:7,worker_label:worker.label,job_id:jobId,attempt_id:null,profile:'standard',status:'quarantined',reason:'stage_stalled',requested_at:new Date().toISOString(),updated_at:new Date().toISOString(),lease_until:new Date(0).toISOString()};

async function fixture(run,options={}) {
 const oldFetch=globalThis.fetch,previous={...process.env};
 Object.assign(process.env,{NEXT_PUBLIC_SUPABASE_URL:'https://recovery.test',SUPABASE_SERVICE_ROLE_KEY:'test',VAST_INT8_ENDPOINT_ID:'38350',VAST_INT8_ENDPOINT_NAME:'clipweave-minimax-h3'});
 const v={intent:structuredClone(intent),jobs:[structuredClone(failed)],assigned:[],worker:structuredClone(worker),health:structuredClone(health),deletes:[],cancels:[],events:[],budget:[],...options};
 globalThis.fetch=async(url,init={})=>{
  const req=url instanceof Request?url:null,u=new URL(req?.url??url),method=init.method??req?.method??'GET';
  const raw=init.body??(req&&method!=='GET'?await req.text():null),body=raw?JSON.parse(raw):null;
  if(u.pathname.endsWith('/comfyTR_vast_worker_recovery')) {
   if(method==='POST'){if(!v.intent)v.intent={...structuredClone(intent),...body};return Response.json(null);}
   if(method==='GET')return Response.json(u.searchParams.has('instance_id')?v.intent:u.searchParams.has('removal_started_at')?v.budget:!v.intent||v.intent.status==='recovered'?[]:[v.intent]);
   if(u.searchParams.get('status')==='eq.recovered'&&v.intent.status!=='recovered')return Response.json(null);
   if(body.lease_token) {if(v.leaseBusy)return Response.json(null);Object.assign(v.intent,body);return Response.json(v.intent);}
   if(body.lease_token===null){Object.assign(v.intent,body);return Response.json(null);}
   if(v.loseRecoveryLease)return Response.json(null);
   Object.assign(v.intent,body);return Response.json({instance_id:501});
  }
  if(u.pathname.endsWith('/comfyTR_vast_startup_watchdog')) {
   if(body.lease_token){if(v.poolBusy)return Response.json(null);v.poolToken=body.lease_token;return Response.json({profile:'standard'});}
   if(body.lease_token===null){v.poolToken=null;return Response.json(null);}
   return Response.json(v.losePoolLease?null:{profile:'standard'});
  }
  if(u.pathname.endsWith('/comfyTR_render_jobs')){
   if(u.searchParams.has('status')){v.assignmentQueries??=[];v.assignmentQueries.push(u.searchParams.get('or'));v.assignedReads=(v.assignedReads??0)+1;return Response.json(v.lateAssignment&&v.assignedReads>1?[v.lateAssignment]:v.assigned);}
   return Response.json(v.jobs.filter(row=>u.searchParams.get('id')?.includes(row.id)));
  }
  if(u.pathname.endsWith('/comfyTR_vast_worker_events')){v.events.push(body);return Response.json({});}
  throw Error(`Unexpected ${method} ${u.pathname}`);
 };
 v.runtime={inventory:async()=>v.worker?[v.worker]:[],provider:async(path,method='GET')=>{
  assert.equal(path,'instances/501/');
  if(method==='DELETE'){v.deletes.push(501);if(v.deleteTimeout)throw Error('Provider response lost');return{success:true};}
  return{instances:v.worker};
 },health:async(url,body)=>{
  if(url.endsWith('/cancel')){v.cancels.push(body);return{cancelled:true,status:'stopping'};}
  if(v.healthUnavailable)throw Error('Health unavailable');return v.health;
 }};
 try{await run(v);}finally{globalThis.fetch=oldFetch;for(const k of Object.keys(process.env))if(!(k in previous))delete process.env[k];Object.assign(process.env,previous);}
}

test('terminal A orphan is removed without touching waiting B or healthy C; disappearance confirms release',async()=>fixture(async v=>{
 v.assigned=[{id:'B',status:'queued',runpod_job_id:'vast:waiting:B'}, {id:'C',status:'running',runpod_job_id:'vast:direct:C',worker_metadata:{vast_worker:{instance_id:502}}}];
 assert.deepEqual(await recoverVastWorkers('standard',v.runtime),[{instance_id:501,status:'removing'}]);
 assert.deepEqual(v.deletes,[501]);assert.equal(v.intent.status,'removing');assert.ok(v.intent.removal_started_at);
 v.worker=null;
 assert.deepEqual(await recoverVastWorkers('standard',v.runtime),[{instance_id:501,status:'removed'}]);
 assert.equal(v.intent.status,'recovered');assert.deepEqual(v.deletes,[501]);
}));

test('unknown active IDs and active assignments protect the worker',async()=>{
 await fixture(async v=>{v.health.active_job_ids.push('unknown');await recoverVastWorkers('standard',v.runtime);assert.equal(v.intent.status,'protected');assert.deepEqual(v.deletes,[]);});
 await fixture(async v=>{v.assigned=[{id:'new-user',status:'running',worker_metadata:{vast_worker:{instance_id:501}}}];await recoverVastWorkers('standard',v.runtime);assert.equal(v.intent.status,'protected');assert.deepEqual(v.deletes,[]);});
 await fixture(async v=>{v.assigned=[{id:'in-flight',status:'queued',runpod_job_id:'vast:dispatching:in-flight'}];await recoverVastWorkers('standard',v.runtime);assert.equal(v.intent.status,'protected');assert.deepEqual(v.deletes,[]);});
});

test('attempt-scoped cancellation is sent once before bounded removal',async()=>fixture(async v=>{
 v.intent.attempt_id=attempt;v.jobs[0].attempt_id=attempt;
 v.health={...health,capabilities:['cancel','attempt_fencing'],active_attempts:[{job_id:jobId,attempt_id:attempt}]};
 assert.equal((await recoverVastWorkers('standard',v.runtime))[0].status,'cancelling');
 assert.deepEqual(v.cancels,[{job_id:jobId,attempt_id:attempt}]);assert.deepEqual(v.deletes,[]);
 await recoverVastWorkers('standard',v.runtime);assert.equal(v.cancels.length,1);assert.deepEqual(v.deletes,[]);
 v.intent.cancel_requested_at=new Date(Date.now()-61_000).toISOString();
 await recoverVastWorkers('standard',v.runtime);assert.deepEqual(v.deletes,[501]);assert.equal(v.cancels.length,1);
}));

test('new attempts, worker identity mismatch and unavailable health cannot authorize a kill',async()=>{
 const wrong={...intent,attempt_id:attempt};
 assert.equal(orphanedVastWorkerDecision(wrong,worker,health,[failed],[]),'protected');
 assert.equal(orphanedVastWorkerDecision(intent,worker,{...health,active_job_ids:[],busy:true},[failed],[]),'protected');
 assert.equal(orphanedVastWorkerDecision({...intent,attempt_id:attempt},worker,{...health,capabilities:['cancel']},[{...failed,attempt_id:attempt}],[]),'protected');
 assert.equal(orphanedVastWorkerDecision(intent,{...worker,machine_id:8},health,[failed],[]),'protected');
 // An undelivered hand-off: the requeued job no longer names the worker and is mid-dispatch elsewhere.
 const undelivered={...intent,reason:'handoff_undelivered'},idle={...health,ready:true,busy:false,active_job_ids:[]};
 const requeued={id:jobId,status:'queued',runpod_job_id:`vast:dispatching:${jobId}`,render_profile:'standard',worker_metadata:{}};
 assert.equal(orphanedVastWorkerDecision(undelivered,worker,idle,[requeued],[requeued]),'remove');
 assert.equal(orphanedVastWorkerDecision(intent,worker,idle,[requeued],[requeued]),'protected','other reasons keep the dispatch guard');
 assert.equal(orphanedVastWorkerDecision(undelivered,worker,{...idle,active_job_ids:['other'],busy:true},[requeued],[]),'protected','real work on it stays protected');
 assert.equal(orphanedVastWorkerDecision(undelivered,worker,idle,[requeued],[{...requeued,runpod_job_id:`vast:running:${jobId}`,status:'running',worker_metadata:{vast_worker:{instance_id:501,machine_id:7}}}]),'protected');
 await fixture(async v=>{v.healthUnavailable=true;await recoverVastWorkers('standard',v.runtime);assert.equal(v.intent.status,'protected');assert.deepEqual(v.deletes,[]);});
});

test('lost delete acknowledgement has bounded delayed retries after fresh checks and does not release capacity',async()=>fixture(async v=>{
 await recoverVastWorkers('standard',v.runtime);assert.deepEqual(v.deletes,[501]);assert.equal(v.intent.status,'removing');
 await recoverVastWorkers('standard',v.runtime);assert.deepEqual(v.deletes,[501]);assert.equal(v.intent.status,'removing');
 for(let i=0;i<2;i++){v.intent.removal_requested_at=new Date(Date.now()-31_000).toISOString();await recoverVastWorkers('standard',v.runtime);}
 assert.deepEqual(v.deletes,[501,501,501]);
 v.intent.removal_requested_at=new Date(Date.now()-31_000).toISOString();await recoverVastWorkers('standard',v.runtime);
 assert.equal(v.intent.status,'exhausted');assert.deepEqual(v.deletes,[501,501,501]);
},{deleteTimeout:true}));

test('fully dead health needs repeated durable observations; previously unknown active work stays protected',async()=>{
 await fixture(async v=>{
  v.healthUnavailable=true;await recoverVastWorkers('standard',v.runtime);assert.equal(v.intent.status,'protected');assert.equal(v.intent.unhealthy_checks,1);assert.deepEqual(v.deletes,[]);
  v.intent.first_unhealthy_at=new Date(Date.now()-121_000).toISOString();await recoverVastWorkers('standard',v.runtime);
  assert.deepEqual(v.deletes,[501]);
 });
 await fixture(async v=>{
  v.health.active_job_ids.push('unknown');await recoverVastWorkers('standard',v.runtime);assert.equal(v.intent.unknown_active_seen,true);
  v.healthUnavailable=true;v.intent.first_unhealthy_at=new Date(Date.now()-121_000).toISOString();v.intent.unhealthy_checks=2;
  await recoverVastWorkers('standard',v.runtime);assert.deepEqual(v.deletes,[]);assert.equal(v.intent.status,'protected');
 });
});

test('assignment committed during recovery is protected by the final pre-delete check',async()=>fixture(async v=>{
 v.lateAssignment={id:'late-user',status:'running',worker_metadata:{vast_worker:{instance_id:501}}};
 await recoverVastWorkers('standard',v.runtime);assert.equal(v.intent.status,'protected');assert.deepEqual(v.deletes,[]);
}));

test('unknown Standard dispatch protects Enhanced borrowing and recovery supports native authenticated workers',async()=>{
 await fixture(async v=>{
  v.assigned=[{id:'standard-borrower',status:'queued',render_profile:'standard',runpod_job_id:'vast:dispatching:standard-borrower'}];
  await recoverVastWorkers('standard',v.runtime);assert.deepEqual(v.deletes,[]);
  assert.ok(v.assignmentQueries.every(query=>query.includes('runpod_job_id.like.vast:dispatching:%')&&!query.includes('render_profile')));
 });
 await fixture(async v=>{
  v.worker.label='clipweave-minimax-h3:38350:48221';v.intent.worker_label=v.worker.label;v.health.protocol=1;
  await recoverVastWorkers('standard',v.runtime);assert.deepEqual(v.deletes,[501]);
 });
});

test('a new idle launcher failure is recovered only after prior authenticated idle readiness',async()=>{
 await fixture(async v=>{
  v.health={...health,ready:true,busy:false,active_job_ids:[]};
  await recoverVastWorkers('standard',v.runtime);assert.equal(v.intent.status,'recovered');assert.equal(v.intent.job_id,null);assert.ok(v.intent.last_authenticated_at);
  v.healthUnavailable=true;await recoverVastWorkers('standard',v.runtime);assert.equal(v.intent.unhealthy_checks,1);assert.deepEqual(v.deletes,[]);
  v.intent.first_unhealthy_at=new Date(Date.now()-121_000).toISOString();
  await recoverVastWorkers('standard',v.runtime);assert.deepEqual(v.deletes,[501]);
 },{intent:null});
 await fixture(async v=>{v.healthUnavailable=true;await recoverVastWorkers('standard',v.runtime);assert.equal(v.intent,null);assert.deepEqual(v.deletes,[]);},{intent:null});
});

test('idle readiness does not override later unknown work, and completed delivery receives cleanup grace',async()=>{
 await fixture(async v=>{
  v.health={...health,ready:true,busy:false,active_job_ids:[]};await recoverVastWorkers('standard',v.runtime);
  v.health={...health,active_job_ids:['unknown']};await recoverVastWorkers('standard',v.runtime);assert.equal(v.intent.unknown_active_seen,true);
  v.healthUnavailable=true;v.intent.first_unhealthy_at=new Date(Date.now()-121_000).toISOString();v.intent.unhealthy_checks=2;
  await recoverVastWorkers('standard',v.runtime);assert.deepEqual(v.deletes,[]);
 },{intent:null});
 await fixture(async v=>{
  v.jobs[0].status='completed';v.jobs[0].updated_at=new Date().toISOString();
  await recoverVastWorkers('standard',v.runtime);assert.deepEqual(v.deletes,[]);assert.equal(v.intent,null);
  v.jobs[0].updated_at=new Date(Date.now()-301_000).toISOString();
  await recoverVastWorkers('standard',v.runtime);assert.deepEqual(v.deletes,[501]);
 },{intent:null});
});

test('recovery lease, admission lease and rolling replacement budget fail closed',async()=>{
 for(const options of [{leaseBusy:true},{poolBusy:true},{loseRecoveryLease:true},{losePoolLease:true},{budget:[{},{},{}]}]) {
  await fixture(async v=>{await recoverVastWorkers('standard',v.runtime);assert.deepEqual(v.deletes,[]);},options);
 }
});
