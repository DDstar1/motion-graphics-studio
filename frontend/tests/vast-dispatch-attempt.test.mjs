import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { isPlatformAdmin } from '../src/lib/server/billing-access.ts';

const jobId='10000000-0000-4000-8000-000000000001';
const owner='20000000-0000-4000-8000-000000000002',project='30000000-0000-4000-8000-000000000003',clip='40000000-0000-4000-8000-000000000004';
let sequence=0;

// Execute the actual dispatcher with all external effects replaced. No sockets,
// storage, GPU rentals, account credentials or generated media enter these tests.
async function load(dependencies){
 const key=`dispatch-attempt-${sequence++}`;globalThis[key]=dependencies;
 let source=ts.transpileModule(await readFile(new URL('../src/lib/server/vast-dispatch.ts',import.meta.url),'utf8'),{
  compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022},
 }).outputText;
 source=source.replace(/import ["']server-only["'];\s*/g,'').replace(/import\s+(\{[^;]+?\})\s+from\s+["']([^"']+)["'];/g,(statement,bindings,specifier)=>{
  assert.ok(Object.hasOwn(dependencies,specifier),`Unmocked dispatcher dependency ${specifier}`);
  return`const ${bindings.replace(/\bas\b/g,':')}=globalThis[${JSON.stringify(key)}][${JSON.stringify(specifier)}];`;
 });
 return import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}#${key}`);
}

async function fixture(run,overrides={}){
 const oldLog=console.log,oldInfo=console.info,oldError=console.error,oldWarn=console.warn;
 const state={job:{id:jobId,owner_id:owner,project_id:project,clip_id:clip,status:'queued',runpod_job_id:`vast:waiting:${jobId}`,
  created_at:new Date().toISOString(),updated_at:new Date().toISOString(),render_profile:'standard',worker_metadata:{vast_market:{workers_running:0}}},
  sent:[],mutations:[],deleted:[],routes:0,quarantined:false,leaseAfterRoute:false,supportsAttempts:true,logs:[],...overrides};
 console.log=console.info=console.error=console.warn=(...args)=>state.logs.push(args.map(value=>value instanceof Error?value.message:value));
 const worker={instance_id:501,machine_id:7,gpu_name:'Synthetic',dollars_per_hour:.3};
 const db={auth:{admin:{getUserById:async()=>({data:{user:{email:state.email}},error:null})}},from(table){
  let patch,count=false;const filters=[];
  const q={select(_fields,options){count=options?.count==='exact';return q;},eq(k,v){filters.push([k,'eq',v]);return q;},
   in(k,v){filters.push([k,'in',v]);return q;},neq(k,v){filters.push([k,'neq',v]);return q;},like(){return q;},or(){return q;},lt(){return q;},
   update(v){patch=v;return q;},maybeSingle(){return done(true);},single(){return done(true);},then(resolve,reject){return done(false).then(resolve,reject);}};
  async function done(single){
   if(table==='comfyTR_vast_startup_watchdog')return{data:{lease_until:state.leaseAfterRoute&&state.routes?new Date(Date.now()+60_000).toISOString():new Date(0).toISOString()},error:null};
   if(table==='comfyTR_projects')return{data:{project_kind:'story',default_narrator_voice:null},error:null};
   if(table==='comfyTR_gpu_rentals')return{data:{id:'account-rental',status:'active',profile:'standard',fast:false,current_job:jobId,choice:{}},error:null};
   assert.equal(table,'comfyTR_render_jobs');
   if(count)return{data:null,count:1,error:null};
   let matches=filters.every(([k,op,v])=>op==='in'?v.includes(state.job[k]):op==='neq'?state.job[k]!==v:state.job[k]===v);
   if(patch?.runpod_job_id===`vast:dispatching:${jobId}`&&!state.job.runpod_job_id.startsWith('vast:waiting:'))matches=false;
   if(patch&&matches){state.mutations.push(structuredClone(patch));Object.assign(state.job,structuredClone(patch));}
   return{data:matches?(single?structuredClone(state.job):[structuredClone(state.job)]):(single?null:[]),error:null};
  }
  return q;
 },rpc:async()=>({data:true,error:null})};
 const vast={
  routeDedicatedGpu:async()=>{state.dedicatedRoutes=(state.dedicatedRoutes??0)+1;return{key:'',grant:{direct_url:'https://synthetic.test',managed_volume:true,supportsAttemptFencing:true},worker,workerProfile:'standard',requestIndex:0};},
  routeVastJobWorker:async(_profile,_reuse,_fallback,_demand,_blocked,_mode,fast)=>{state.fast=fast;state.routes++;if(state.quarantineOnRoute)state.quarantined=true;return{key:'',grant:{direct_url:'https://synthetic.test',managed_volume:!state.native,supportsAttemptFencing:state.supportsAttempts},worker,workerProfile:'standard',requestIndex:0};},
  startVastRender:async(_key,_grant,input)=>{state.sent.push(structuredClone(input));
   assert.equal(state.job.runpod_job_id,`vast:assigned:${jobId}`,'identity must be durable before remote execution');
   assert.equal(state.job.worker_metadata.vast_worker.instance_id,501);
   assert.equal(state.job.attempt_id,input.delivery.attempt_id??null);
   assert.equal(state.job.worker_metadata.vast_rate_cents_per_hour,30,'billing rate must be durable before callback');
   assert.ok(state.job.worker_metadata.waiting_ms>=0);
   assert.equal(state.job.worker_metadata.cold_boot_ms,state.job.worker_metadata.waiting_ms,'cold boot accounting must survive a lost acknowledgement');
   if(state.onSend)await state.onSend(state,input);
   if(state.rejectBusy){const error=new Error('Worker is busy');error.workerRejectedSubmission=true;throw error;}
   if(state.lostAck)throw Error('Synthetic lost acknowledgement');
   if(state.undelivered){state.undelivered=false;const error=new Error('timed out before the request was sent');error.requestUndelivered=true;throw error;}
   return`vast:direct:${jobId}`;
  },
  restoreVastIdleTimeout:async()=>undefined,vastWorkerFor:async()=>worker,assignedVastWorkerStopped:async()=>false,
  vastStartupWorkers:async()=>[],assertVastActivationFunding:async()=>undefined,usesManagedVastVolumeWorkers:()=>true,
 };
 const dependencies={
  '../account-gpu-policy.ts':{accountGpuGenerationEnabled:()=>state.accountGpu===true},
  './account-gpu-rental.ts':{accountGpuStartupProgress:async()=>({instanceId:null,progress:null}),ensureAccountGpuRental:async(ownerId,id)=>{
    assert.equal(ownerId,owner);assert.equal(id,jobId);state.accountAttachments=(state.accountAttachments??0)+1;
    if(state.accountEnsureError)throw new Error(state.accountEnsureError);
    state.job.gpu_rental_id='account-rental';return 'account-rental';
  }},
  './billing-access.ts':{isPlatformAdmin},
  '../vast-liveness-policy.ts':{vastFailureReason:()=>null},'./debug-log.ts':{debugLog(){},logRouteCall:(_s,_e,request,handler)=>handler(request)},'@/lib/server/debug-log':{debugLog(){},logRouteCall:(_s,_e,request,handler)=>handler(request)},'@/lib/server/admin':{adminClient:()=>db},
  '@/lib/server/render-delivery':{createRenderDeliveryToken:(_job,path,attempt)=>({token:'synthetic',expiresAt:Date.now()+60_000,attempt})},
  '@/lib/server/video-storage':{getRenderPayload:async()=>({workflow:{synthetic:true}}),deleteRenderPayload:async id=>state.deleted.push(id),r2VideoPath:key=>`r2:${key}`,signedVideoUpload:async()=> 'https://storage.synthetic/upload'},
  '@/lib/server/vast-render':vast,'./vast-render.ts':vast,
  './vast-demand-resume.ts':{resumeVastForDemand:async()=>({status:'ready',recruitmentBlocked:false}),recordVastDemandReady:async()=>undefined},
  '../vast-host-ranking.ts':{vastStartupTiming:()=>null},'@/lib/server/internal-render':{internalRenderHeaders:()=>({})},
  '@/lib/server/vast-startup-watchdog':{checkVastStartup:async()=> 'progressing',cachedVastStartupProgress:async()=>null,cachedVastStartupProgressByInstance:async()=>({})},
  '../startup-progress.ts':{queuedHandoffProgress:value=>value,queuedAllocationFailureProgress:()=>null},
  '../vast-operation-error.ts':{vastFundingFailureMessage:()=>null},
  '../vast-queue-policy.ts':{vastQueueAction:()=> 'wait',hasRecentVastStartupProgress:()=>false,VAST_QUEUE_TIMEOUT_MS:3600_000,VAST_STARTUP_TIMEOUT_MS:5400_000},
  './vast-queue-order.ts':{vastQueueTurn:async()=>state.notTurn?{turn:false,position:3,ahead:2}:{turn:true,position:1,ahead:0}},
  './vast-worker-recovery.ts':{quarantinedVastWorkerIds:async()=>new Set(state.quarantined?[501]:[]),
   quarantineVastWorker:async(job,reason)=>{state.quarantinedJobs=[...(state.quarantinedJobs??[]),{instance:job.worker_metadata.vast_worker.instance_id,reason}];}},
  './vast-worker-events.ts':{logVastWorkerEvent:async event=>{state.events=[...(state.events??[]),event];}},
 };
 const module=await load(dependencies);
 try{await run({state,dispatch:()=>module.dispatchVastJob(jobId)});}finally{console.log=oldLog;console.info=oldInfo;console.error=oldError;console.warn=oldWarn;for(const k of Object.keys(globalThis))if(k.startsWith('dispatch-attempt-'))delete globalThis[k];}
}

test('dispatcher persists negotiated attempt and worker before one remote submission',async()=>fixture(async({state,dispatch})=>{
 await dispatch();assert.equal(state.sent.length,1);assert.match(state.job.attempt_id,/^[a-f0-9-]{36}$/);
 assert.equal(state.sent[0].delivery.attempt_id,state.job.attempt_id);assert.equal(state.job.runpod_job_id,`vast:direct:${jobId}`);
 await dispatch();assert.equal(state.sent.length,1);
}));

test('account GPU routing bypasses the shared turn and uses only its dedicated rental',async()=>fixture(async({state,dispatch})=>{
 await dispatch();
 assert.equal(state.accountAttachments,1);
 assert.equal(state.dedicatedRoutes,1);
 assert.equal(state.routes,0);
 assert.equal(state.sent.length,1);
 assert.equal(state.job.gpu_rental_id,'account-rental');
 assert.equal(state.job.worker_metadata.vast_queue_position,1);
},{accountGpu:true,notTurn:true}));

test('account allocation errors never fall back to another account or the shared worker',async()=>{
 for(const message of ['No GPU currently meets the generation requirements.','INSUFFICIENT_FUNDS:54'])
  await fixture(async({state,dispatch})=>{
   await dispatch();
   assert.equal(state.routes,0);
   assert.equal(state.dedicatedRoutes??0,0);
   assert.equal(state.sent.length,0);
  },{accountGpu:true,accountEnsureError:message});
});

test('ambiguous remote acknowledgement remains assigned and cannot submit twice',async()=>fixture(async({state,dispatch})=>{
 await dispatch();assert.equal(state.job.runpod_job_id,`vast:assigned:${jobId}`);assert.equal(state.sent.length,1);
 await dispatch();assert.equal(state.sent.length,1);assert.equal(state.job.runpod_job_id,`vast:assigned:${jobId}`);
},{lostAck:true}));

test('definitive pre-admission busy rejection requeues safely and a later retry gets a new attempt',async()=>fixture(async({state,dispatch})=>{
 await dispatch();const oldAttempt=state.sent[0].delivery.attempt_id;
 assert.equal(state.job.runpod_job_id,`vast:waiting:${jobId}`);assert.equal(state.job.attempt_id,null);assert.equal(state.job.progress,null);
 assert.equal(state.job.worker_metadata.vast_worker,undefined);assert.deepEqual(state.deleted,[]);
 state.rejectBusy=false;await dispatch();assert.equal(state.sent.length,2);assert.notEqual(state.sent[1].delivery.attempt_id,oldAttempt);
 assert.equal(state.job.runpod_job_id,`vast:direct:${jobId}`);assert.deepEqual(state.deleted,[jobId]);
},{rejectBusy:true}));

test('completion racing the accepted response remains terminal and is not overwritten',async()=>fixture(async({state,dispatch})=>{
 await dispatch();assert.equal(state.job.status,'completed');assert.equal(state.job.worker_metadata.completed_receipt,true);
 await dispatch();assert.equal(state.sent.length,1);
},{onSend:async state=>{state.job.status='completed';state.job.worker_metadata={...state.job.worker_metadata,completed_receipt:true};}}));

test('fresh quarantine or admission lease prevents remote submission',async()=>{
 for(const options of[{quarantineOnRoute:true},{leaseAfterRoute:true}])await fixture(async({state,dispatch})=>{
  await dispatch();assert.equal(state.sent.length,0);assert.equal(state.job.runpod_job_id,`vast:waiting:${jobId}`);
 },options);
});

test('legacy native capabilities retain NULL attempt and legacy callback contract',async()=>fixture(async({state,dispatch})=>{
 await dispatch();assert.equal(state.job.attempt_id,null);assert.equal(Object.hasOwn(state.sent[0].delivery,'attempt_id'),false);
},{supportsAttempts:false,native:true}));

test('native submission forwards the unchanged signed capacity grant without local capability fields',async()=>{
 const previous=process.env.CLIPWEAVE_WORKER_AUTH;process.env.CLIPWEAVE_WORKER_AUTH='true';
 const key=`native-start-${sequence++}`,sent=[];
 globalThis[key]={clipweaveWorkerRequest:async(url,body)=>{sent.push({url,body});return{accepted:true,job_id:jobId};}};
 let source=ts.transpileModule(await readFile(new URL('../src/lib/server/vast-render.ts',import.meta.url),'utf8'),{
  compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022},
 }).outputText;
 source=source.replace(/import ["']server-only["'];\s*/g,'')
  .replace(/export\s+\{[^;]+?\}\s+from\s+["'][^"']+["'];/g,'')
  .replace(/import\s+(\{[^;]+?\})\s+from\s+["']([^"']+)["'];/g,(_statement,bindings,specifier)=>
   `const ${bindings.replace(/\bas\b/g,':')}=${specifier==='../clipweave-worker-client.ts'?`globalThis[${JSON.stringify(key)}]`:specifier==='../coalesced-read.ts'?'{coalescedRead:read=>read,VAST_INSTANCE_LIST_TTL_MS:0}':'{}'};`);
 try{
  const {startVastRender}=await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}#${key}`);
  const signed={url:'http://capacity.synthetic:3000',request_idx:1,reqnum:1,cost:100,signature:'synthetic-signed-task'};
  await startVastRender('',{...signed,direct_url:'https://worker.synthetic',supportsAttemptFencing:true},{delivery:{job_id:jobId}});
  assert.deepEqual(sent[0].body.capacity_grant,signed);
  await startVastRender('',{direct_url:'https://worker.synthetic',managed_volume:true,supportsAttemptFencing:true},{delivery:{job_id:jobId}});
  assert.equal(Object.hasOwn(sent[1].body,'capacity_grant'),false);
 }finally{delete globalThis[key];if(previous===undefined)delete process.env.CLIPWEAVE_WORKER_AUTH;else process.env.CLIPWEAVE_WORKER_AUTH=previous;}
});

test('a render waiting behind another project stays queued without contacting a worker',async()=>fixture(async({state,dispatch})=>{
 await dispatch();assert.equal(state.sent.length,0);assert.equal(state.job.runpod_job_id,`vast:waiting:${jobId}`);
 assert.equal(state.job.worker_metadata.vast_queue_position,3);assert.equal(state.job.worker_metadata.vast_queue_turn_at,null);
 state.notTurn=false;await dispatch();assert.equal(state.sent.length,1);assert.ok(state.job.worker_metadata.vast_queue_turn_at);
},{notTurn:true}));

test('queued Fast jobs use a datacenter only for the owner account', async () => {
 for (const [email, expected] of [['user@example.com', false], ['abhuluimendestiny@gmail.com', true]]) {
  await fixture(async ({state, dispatch}) => {
   state.job.worker_metadata.generation_speed = 'fast';
   await dispatch();
   assert.equal(state.fast, expected);
   assert.equal(state.sent.length, 1);
  }, { email });
 }
});

test('a hand-off that never reached the worker requeues at once and marks that worker and machine',async()=>fixture(async({state,dispatch})=>{
 await dispatch();
 assert.equal(state.job.runpod_job_id,`vast:waiting:${jobId}`);assert.equal(state.job.attempt_id,null);assert.equal(state.job.progress,null);
 assert.deepEqual(state.quarantinedJobs,[{instance:501,reason:'handoff_undelivered'}]);
 assert.equal(state.events[0].event,'startup_failure_detected');assert.equal(state.events[0].details.machine_id,7);
 assert.deepEqual(state.deleted,[],'the payload is kept for the retry');
 await dispatch();assert.equal(state.sent.length,2);assert.equal(state.job.runpod_job_id,`vast:direct:${jobId}`);
},{undelivered:true}));
