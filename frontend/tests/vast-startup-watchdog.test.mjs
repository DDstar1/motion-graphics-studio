import test from 'node:test';
import assert from 'node:assert/strict';
import {checkVastStartup,cachedVastStartupProgressByInstance} from '../src/lib/server/vast-startup-watchdog.ts';
const worker={id:123,machine_id:456,actual_status:'loading',cur_state:'running',label:'clipweave-minimax-h3:38350:48221',status_msg:'failed to copy: write /var/lib/containerd/ingest/data: no space left on device'};
const queued={id:'job',status:'queued',runpod_job_id:'vast:dispatching:job',worker_metadata:{},heartbeat_at:null};
async function fixture(run,overrides={}){
 const previous={...process.env},oldFetch=globalThis.fetch,oldNow=Date.now;
 const v={now:Date.parse('2026-10-24T23:20:00Z'),state:{replacementDay:'2026-10-24',replacementsToday:2,exhaustedUntil:Date.parse('2026-10-25T00:00:00Z')},jobs:[queued],worker:{...worker},events:[],deletes:0,exclusions:[],trace:[],...overrides};
 Object.assign(process.env,{NEXT_PUBLIC_SUPABASE_URL:'https://startup-test.supabase.co',SUPABASE_SERVICE_KEY:'test',SUPABASE_SERVICE_ROLE_KEY:'test',VASTAI_API_KEY:'test',VAST_INT8_ENDPOINT_ID:'38350',VAST_INT8_ENDPOINT_NAME:'clipweave-minimax-h3'});Date.now=()=>v.now;
 globalThis.fetch=async(url,options={})=>{
  const u=new URL(url),method=options.method??'GET',body=options.body?JSON.parse(options.body):{};
  if(u.hostname==='startup-test.supabase.co'){
   if(u.pathname.endsWith('/comfyTR_vast_worker_events')){v.events.push(body);return Response.json({});}
   if(u.pathname.endsWith('/comfyTR_render_jobs')){v.onJobs?.(v);if(v.jobsError)return Response.json({message:'unavailable'},{status:500});return Response.json(v.jobs);}
   if(u.pathname.endsWith('/comfyTR_vast_startup_watchdog')){
    if(method==='POST')return Response.json({});
    if(method==='GET')return Response.json(v.cacheRead??v.lease);
    if(body.lease_token){if(v.busy)return Response.json(null);v.lease={lease_token:body.lease_token,lease_until:body.lease_until};return Response.json({state:structuredClone(v.state)});}
    if(body.state){if(u.searchParams.get('lease_token')!==`eq.${v.lease.lease_token}`)return Response.json(null);v.state=structuredClone(body.state);v.lease.lease_until=body.lease_until;v.trace.push('saved');return Response.json({profile:'standard'});}
    if(body.lease_token===null)v.lease=null;
    return Response.json({});
   }
  }
  if(u.hostname==='logs.test')return new Response(v.logs?.[u.pathname.slice(1)]??'');
  if(u.pathname==='/api/v1/instances/')return Response.json({instances:v.workers??(v.worker?[v.worker]:[])});
  const logId=u.pathname.match(/^\/api\/v0\/instances\/request_logs\/(\d+)\/$/)?.[1];
  if(logId&&v.logs)return Response.json({result_url:`https://logs.test/${logId}`});
  if(u.pathname==='/api/v0/instances/request_logs/123/')return v.logsError?Response.json({error:'unavailable'},{status:429}):Response.json({success:true});
  if(u.pathname==='/api/v0/autojobs/')return Response.json({results:[{id:48221,endpoint_id:38350,search_query:{gpu_ram:{gte:24000},dph_total:{lte:'0.30'}}}]});
  if(u.pathname==='/api/v0/autojobs/48221/'){v.exclusions.push(body);v.onExclude?.(v);return Response.json({success:true});}
  if(u.pathname==='/api/v0/instances/123/'){
   if(method==='GET'){v.onDetail?.(v);if(v.detailStatus)return Response.json({error:'unavailable'},{status:v.detailStatus});return Response.json({instances:v.worker});}
   if(method==='DELETE'){assert.ok(v.state.pending?.removalMayHaveStarted,'Persist deletion intent first');v.deletes++;v.trace.push('DELETE');if(!v.keepAfterDelete)v.worker=null;return Response.json({success:true});}
  }
  throw Error('Unexpected '+method+' '+u.pathname);
 };
 try{await run(v);}finally{globalThis.fetch=oldFetch;Date.now=oldNow;for(const k of Object.keys(process.env))if(!(k in previous))delete process.env[k];Object.assign(process.env,previous);}
}
test('disk-full host replaces immediately for queued demand despite exhausted standby and historical active allowances',async()=>{
 await fixture(async v=>{
  v.state.demandReplacementBudget={scope:'demand',attempts:20,replacementsToday:20,replacementDay:'2026-10-24',exhaustedUntil:v.now+86_400_000};
  assert.equal(await checkVastStartup('standard'),'replaced');assert.equal(v.deletes,1);
  assert.equal(v.state.replacementsToday,2);assert.equal(v.state.demandReplacementBudget.attempts,21);
  assert.ok(v.state.blocked[456]>v.now);assert.match(v.exclusions[0].search_params,/machine_id notin \[456\]/);
  assert.match(v.exclusions[0].search_params,/dph_total <= "0.30"/);
  assert.equal(v.events.find(e=>e.event==='startup_failure_detected').details.reason,'disk_full');
  assert.equal(v.events.find(e=>e.event==='startup_worker_removed').details.provider_confirmed,true);
 });
});
test('idle checker remains capped and never spends active recovery allowance',async()=>{
 await fixture(async v=>{assert.equal(await checkVastStartup('standard'),'exhausted');assert.equal(v.deletes,0);assert.equal(v.state.demandReplacementBudget.attempts,undefined);},{jobs:[]});
});
test('protect a worker which becomes running immediately before removal',async()=>{
 await fixture(async v=>{v.onExclude=()=>{v.worker.actual_status='running';};assert.equal(await checkVastStartup('standard'),'protected');assert.equal(v.deletes,0);assert.equal(v.state.demandReplacementBudget.attempts,0);});
});
test('protect fresh assignment to target or an unknown worker even after replacement admission',async()=>{
 for(const identity of [123,null])await fixture(async v=>{
  v.onExclude=()=>{v.jobs=[queued,{id:'other',status:'running',runpod_job_id:'vast:direct:other',worker_metadata:identity?{vast_worker:{instance_id:identity}}:{},heartbeat_at:new Date(v.now).toISOString()}];};
  assert.equal(await checkVastStartup('standard'),'protected');assert.equal(v.deletes,0);
 });
});
test('ambiguous provider details and database failures never delete a worker',async()=>{
 await fixture(async v=>{v.detailStatus=429;assert.equal(await checkVastStartup('standard'),'protected');assert.equal(v.deletes,0);});
 await fixture(async v=>{v.jobsError=true;await assert.rejects(checkVastStartup('standard'));assert.equal(v.deletes,0);});
});
test('accepted asynchronous deletion waits for provider disappearance without duplicate charge or rapid deletes',async()=>{
 await fixture(async v=>{
  assert.equal(await checkVastStartup('standard'),'replacement_pending');assert.equal(v.deletes,1);assert.equal(v.state.demandReplacementBudget.attempts,1);
  // A later watchdog invocation reconciles the same persisted operation.
  v.now+=61_000;v.worker=null;
  assert.equal(await checkVastStartup('standard'),'replaced');assert.equal(v.deletes,1);assert.equal(v.state.pending,undefined);assert.equal(v.state.demandReplacementBudget.attempts,1);
 },{keepAfterDelete:true});
});
test('ordinary loading without logs or explicit disk failure is preserved',async()=>{
 await fixture(async v=>{v.worker.status_msg='Downloading image';assert.equal(await checkVastStartup('standard'),'logs_unavailable');assert.equal(v.deletes,0);});
});

test('provider disk-full status recovers even when the log endpoint fails',async()=>{
 await fixture(async v=>{assert.equal(await checkVastStartup('standard'),'replaced');assert.equal(v.deletes,1);},{logsError:true});
});
test('lease loss after host exclusion prevents destructive provider request',async()=>{
 await fixture(async v=>{v.onExclude=()=>{v.lease.lease_token='another-owner';};await assert.rejects(checkVastStartup('standard'));assert.equal(v.deletes,0);});
});

test('uncertain details after accepted DELETE retain removal intent instead of recruiting again',async()=>{
 await fixture(async v=>{
  assert.equal(await checkVastStartup('standard'),'replacement_pending');
  v.now+=61_000;v.detailStatus=429;
  assert.equal(await checkVastStartup('standard'),'replacement_pending');
  assert.equal(v.deletes,1);assert.ok(v.state.pending?.removalMayHaveStarted);
  assert.equal(v.state.demandReplacementBudget.attempts,1);
 },{keepAfterDelete:true});
});

test('startup evidence retains its age for every worker when another worker owns the pool display',async()=>{
 const ready={...worker,actual_status:'running',status_msg:''};
 const downloading={...ready,id:124,machine_id:457};
 await fixture(async v=>{
  await checkVastStartup('standard');
  const initialReady=v.state.progressByInstance['123'].updated_at;
  const initialDownload=v.state.progressByInstance['124'].updated_at;
  assert.equal(v.state.progressInstanceId,123);
  v.cacheRead={state:v.state,checked_at:new Date(v.now).toISOString()};
  const all=await cachedVastStartupProgressByInstance('standard');
  assert.equal(all['123'].stage,'handoff');
  assert.equal(all['124'].stage,'downloading');
  v.now+=61_000;
  await checkVastStartup('standard');
  assert.equal(v.state.progressByInstance['123'].updated_at,initialReady);
  assert.equal(v.state.progressByInstance['124'].updated_at,initialDownload,
   'the hidden worker must not become fresh just because it was not selected');
  v.workers=[downloading];v.now+=61_000;
  await checkVastStartup('standard');
  assert.equal(v.state.progressInstanceId,124);
  assert.equal(v.state.progress.updated_at,initialDownload);
  assert.equal(v.state.progressByInstance['123'],undefined,'removed worker evidence is discarded');
  v.logs['124']='[ClipWeave startup] {"stage":"downloading","model_index":2,"model_total":7,"percent":21}';
  v.now+=61_000;
  await checkVastStartup('standard');
  assert.equal(v.state.progressByInstance['124'].updated_at,new Date(v.now).toISOString());
  v.cacheRead={state:v.state,checked_at:new Date(v.now-151_000).toISOString()};
  assert.equal((await cachedVastStartupProgressByInstance('standard'))['124'].stale,true);
 },{workers:[ready,downloading],logs:{123:'CLIPWEAVE_READY',124:'[ClipWeave startup] {"stage":"downloading","model_index":2,"model_total":7,"percent":20}'}});
});

const cdiFailure='Error response from daemon: failed to create task for container: OCI runtime create failed: failed to inject CDI devices: unresolvable CDI devices gpu=3';
test('created container with current CDI failure is replaced without readable logs',async()=>{
 await fixture(async v=>{v.worker.actual_status='created';v.worker.status_msg=cdiFailure;
  assert.equal(await checkVastStartup('standard'),'replaced');assert.equal(v.deletes,1);
  assert.equal(v.events.find(e=>e.event==='startup_failure_detected').details.reason,'container_creation_failed');
  assert.ok(v.state.blocked[456]>v.now);
 });
});
test('normal created contracts and recovered creation failures stay protected',async()=>{
 await fixture(async v=>{v.worker.actual_status='created';v.worker.status_msg='Creating container';
  assert.equal(await checkVastStartup('standard'),'progressing');assert.equal(v.deletes,0);
 });
 await fixture(async v=>{v.worker.actual_status='created';v.worker.status_msg=cdiFailure;
  v.onDetail=()=>{v.worker.status_msg='Creating container';};
  assert.equal(await checkVastStartup('standard'),'protected');assert.equal(v.deletes,0);
 });
});
test('created failure cannot override an assignment racing replacement',async()=>{
 await fixture(async v=>{v.worker.actual_status='created';v.worker.status_msg=cdiFailure;
  v.onExclude=()=>{v.jobs=[{...queued,status:'running',worker_metadata:{vast_worker:{instance_id:123}}}];};
  assert.equal(await checkVastStartup('standard'),'protected');assert.equal(v.deletes,0);
 });
});
