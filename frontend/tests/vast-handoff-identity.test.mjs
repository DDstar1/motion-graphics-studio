import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:https';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { routeVastJobWorker, vastWorkerFor } from '../src/lib/server/vast-render.ts';
import { vastQueueAction, VAST_QUEUE_TIMEOUT_MS, VAST_STARTUP_TIMEOUT_MS } from '../src/lib/vast-queue-policy.ts';
import { vastStartupTiming } from '../src/lib/vast-host-ranking.ts';

const selectedWorker={instance_id:123,machine_id:456,gpu_name:'RTX PRO 4000',gpu_ram_gb:24,
 cpu_ram_gb:64,tflops:44.3,reliability:0.99,location:'Test',dollars_per_hour:0.3};

test('authenticated routing retains the exact selected worker through later telemetry outages and fidelity fallback',async()=>{
 const saved={...process.env},originalFetch=globalThis.fetch;
 const cert=readFileSync(new URL('./fixtures/worker-test.cert.pem',import.meta.url),'utf8');
 const key=readFileSync(new URL('./fixtures/worker-test.key.pem',import.meta.url),'utf8');
 const secret='test-only-handoff-secret-'.repeat(3);
 let primaryReady=true,selectedProfile='standard',telemetryUnavailable=false;
 const server=createServer({cert,key},(request,response)=>{
  if(request.headers.authorization!==`Bearer ${secret}`){response.writeHead(401);response.end('{}');return;}
  response.setHeader('Content-Type','application/json');
  response.end(JSON.stringify({ready:true,busy:false,profile:selectedProfile,protocol:1}));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const directPort=String(server.address().port);
 const workers=[
  {id:123,machine_id:456,label:'clipweave-minimax-h3:38350:48221',actual_status:'running',intended_status:'running',
   public_ipaddr:'127.0.0.1',gpu_name:'RTX PRO 4000',gpu_ram:24576,dph_total:0.3,
   ports:{'3000/tcp':[{HostPort:'32001'}],'18290/tcp':[{HostPort:directPort}]}},
  {id:222,machine_id:789,label:'clipweave-minimax-h3-bf16:40231:50229',actual_status:'running',intended_status:'running',
   public_ipaddr:'127.0.0.1',gpu_name:'RTX 6000 Ada',gpu_ram:49152,dph_total:0.6,
   ports:{'3000/tcp':[{HostPort:'32002'}],'18290/tcp':[{HostPort:directPort}]}},
 ];
 Object.assign(process.env,{VAST_REQUIRE_MODEL_VOLUME:'false',VASTAI_API_KEY:'test-only',CLIPWEAVE_WORKER_AUTH:'true',CLIPWEAVE_WORKER_SECRET:secret,
  CLIPWEAVE_WORKER_TLS_CERT:cert,VAST_INT8_ENDPOINT_ID:'38350',VAST_INT8_ENDPOINT_NAME:'clipweave-minimax-h3',
  VAST_BF16_ENDPOINT_ID:'40231',VAST_BF16_ENDPOINT_NAME:'clipweave-minimax-h3-bf16',VAST_BF16_ACCEPTS_STANDARD:'true'});
 globalThis.fetch=async(raw,options={})=>{
  const url=new URL(raw);
  if(url.pathname==='/rest/v1/comfyTR_vast_worker_recovery')return Response.json([]);
  if(url.pathname==='/api/v1/instances/')return telemetryUnavailable
   ?Response.json({detail:'Fixture provider rate limit'},{status:429}):Response.json({instances:workers,next_token:null});
  if(url.pathname.startsWith('/api/v0/endptjobs/'))return Response.json({result:{api_key:url.pathname.includes('40231')?'enhanced':'standard'}});
  if(url.hostname==='run.vast.ai'){
   const input=JSON.parse(options.body);selectedProfile=input.api_key==='enhanced'?'enhanced':'standard';
   if(selectedProfile==='standard'&&!primaryReady)return Response.json({request_idx:11});
   return Response.json({url:`http://127.0.0.1:${selectedProfile==='enhanced'?'32002':'32001'}`,
    signature:'test-signed-grant',request_idx:selectedProfile==='enhanced'?22:11,reqnum:0,cost:100});
  }
  throw new Error(`Unexpected request ${options.method??'GET'} ${url.pathname}`);
 };
 try{
  const primary=await routeVastJobWorker('standard',0,0,1,true);
  assert.equal(primary.workerProfile,'standard');assert.equal(primary.worker.instance_id,123);
  assert.equal(primary.worker.gpu_ram_gb,24);assert.equal(primary.worker.dollars_per_hour,0.3);
  assert.equal(Object.hasOwn(primary.grant,'worker'),false,'Worker identity is outside the signed capacity payload');
  telemetryUnavailable=true;
  assert.equal(await vastWorkerFor('standard',primary.grant.url),null);
  assert.equal(primary.worker.instance_id,123,'The accepted route does not depend on a later provider lookup');
  telemetryUnavailable=false;primaryReady=false;
  const borrowed=await routeVastJobWorker('standard',0,0,1,true);
  assert.equal(borrowed.workerProfile,'enhanced');assert.equal(borrowed.worker.instance_id,222);
  assert.equal(borrowed.worker.machine_id,789);assert.equal(borrowed.worker.gpu_ram_gb,48);
  assert.equal(borrowed.worker.dollars_per_hour,0.6);
  telemetryUnavailable=true;
  assert.equal(await vastWorkerFor('enhanced',borrowed.grant.url),null);
  assert.equal(borrowed.worker.instance_id,222,'Fallback must carry the selected Enhanced identity');
 }finally{
  globalThis.fetch=originalFetch;
  for(const name of Object.keys(process.env))if(!(name in saved))delete process.env[name];
  Object.assign(process.env,saved);await new Promise(resolve=>server.close(resolve));
 }
});

let dispatchModuleId=0;
async function dispatchFixture(run,{worker=selectedWorker,profile='standard',legacyWorker=null}={}){
 const job={id:'test-job',status:'queued',runpod_job_id:'vast:waiting:test-job',created_at:new Date(Date.now()-30_000).toISOString(),
  owner_id:'owner',project_id:'project',clip_id:'clip',render_profile:'standard',worker_metadata:{vast_demand_resume:{instanceId:123,startedAt:Date.now()-25_000}}};
 const value={job,updates:[],ready:[],telemetryReads:0,route:{key:'test-only',worker,workerProfile:profile,
  grant:{url:'http://127.0.0.1:32001',direct_url:'https://127.0.0.1:32002',signature:'test-signed'},requestIndex:1,fallbackRequestIndex:0}};
 const client={from(table){
  let update,head=false,exclude=false;
  const query={
   update(next){update=next;return query;},
   select(_columns,options){head=!!options?.head;return query;},
   eq(){return query;},or(){return query;},in(){return query;},like(){return query;},
   neq(){exclude=true;return query;},
   async single(){assert.equal(table,'comfyTR_projects');return{data:{project_kind:'story'},error:null};},
   async maybeSingle(){return{data:null,error:null};},
   then(resolve,reject){return execute().then(resolve,reject);},
  };
  async function execute(){
   if(table!=='comfyTR_render_jobs')throw new Error(`Unexpected table ${table}`);
   if(update){value.updates.push(update);Object.assign(job,update);return{data:[{...job}],error:null};}
   return{data:[],count:head&&!exclude?1:0,error:null};
  }
  return query;
 }};
 const dependencies={
  './billing-access.ts':{isPlatformAdmin:()=>false},
  './vast-render.ts':{usesManagedVastVolumeWorkers:()=>false,assertVastActivationFunding:async()=>undefined},
  './vast-worker-recovery.ts':{quarantinedVastWorkerIds:async()=>new Set()},
  '../vast-operation-error.ts':{vastFundingFailureMessage:()=>null},
  '../vast-liveness-policy.ts':{vastFailureReason:()=>null},
  '@/lib/server/admin':{adminClient:()=>client},'./debug-log.ts':{debugLog(){},logRouteCall:(_s,_e,request,handler)=>handler(request)},'@/lib/server/debug-log':{debugLog(){},logRouteCall:(_s,_e,request,handler)=>handler(request)},
  '@/lib/server/render-delivery':{createRenderDeliveryToken:()=>({expiresAt:Date.now()+60_000,token:'test-only-token'})},
  '@/lib/server/video-storage':{getRenderPayload:async()=>({test:'payload'}),deleteRenderPayload:async()=>{},
   r2VideoPath:path=>`r2:videos/${path}`,signedVideoUpload:async()=> 'https://storage.test.invalid/upload'},
  '@/lib/server/vast-render':{routeVastJobWorker:async()=>value.route,startVastRender:async()=> 'vast:direct:test-job',
   restoreVastIdleTimeout:async()=>{},vastWorkerFor:async()=>{value.telemetryReads++;return legacyWorker;},
   assignedVastWorkerStopped:async()=>false,vastStartupWorkers:async()=>[]},
  './vast-demand-resume.ts':{resumeVastForDemand:async()=>({status:'already_starting',recruitmentBlocked:false}),
   recordVastDemandReady:async(...args)=>value.ready.push(args)},
  '@/lib/server/internal-render':{internalRenderHeaders:()=>({})},
  '@/lib/server/vast-startup-watchdog':{checkVastStartup:async()=> 'progressing',cachedVastStartupProgressByInstance:async()=>({}),cachedVastStartupProgress:async()=>null},
  '../startup-progress.ts':{queuedAllocationFailureProgress:()=>null,queuedHandoffProgress:()=>null},
  '../vast-host-ranking.ts':{vastStartupTiming},
  '../vast-queue-policy.ts':{hasRecentVastStartupProgress:()=>false,vastQueueAction,VAST_QUEUE_TIMEOUT_MS,VAST_STARTUP_TIMEOUT_MS},
  './vast-queue-order.ts':{vastQueueTurn:async()=>({turn:true,position:1,ahead:0})},
 };
 const source=await readFile(new URL('../src/lib/server/vast-dispatch.ts',import.meta.url),'utf8');
 const slot=`vast-handoff-dispatch-${dispatchModuleId++}`;globalThis[slot]=dependencies;
 try{
  let code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
  code=code.replace(/import ["']server-only["'];\s*/g,'');
  code=code.replace(/import\s+(\{[^;]+?\})\s+from\s+["']([^"']+)["'];/g,(_statement,bindings,specifier)=>{
   if(!Object.hasOwn(dependencies,specifier))throw new Error(`Unmocked dispatch dependency ${specifier}`);
   return `const ${bindings.replace(/\bas\b/g,':')} = globalThis[${JSON.stringify(slot)}][${JSON.stringify(specifier)}];`;
  });
  const api=await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}#${slot}`);
  await run(value,api.dispatchVastJob);
 }finally{delete globalThis[slot];}
}

test('dispatch persists verified identity and clears the exact wake cycle without an optional telemetry request',async()=>{
 for(const profile of ['standard','enhanced']){
  const worker=profile==='standard'?selectedWorker:{...selectedWorker,instance_id:222,machine_id:789,dollars_per_hour:0.6};
  await dispatchFixture(async(value,dispatch)=>{
   const began=value.job.worker_metadata.vast_demand_resume.startedAt;
   await dispatch(value.job.id);
   assert.equal(value.telemetryReads,0,'Verified routing must not be followed by a fallible identity lookup');
   assert.deepEqual(value.job.worker_metadata.vast_worker,worker);
   assert.equal(value.job.worker_metadata.worker_profile,profile);
   assert.equal(value.job.worker_metadata.vast_rate_cents_per_hour,profile==='standard'?30:60);
   assert.deepEqual(value.ready,[[profile,worker.instance_id,profile==='standard'?began:undefined]]);
   assert.equal(value.job.runpod_job_id,'vast:direct:test-job');
  },{worker,profile});
 }
});

test('legacy routing never substitutes the cached wake target for missing assignment evidence',async()=>{
 await dispatchFixture(async(value,dispatch)=>{
  delete value.route.grant.direct_url;
  await dispatch(value.job.id);
  assert.equal(value.telemetryReads,1);assert.equal(value.job.worker_metadata.vast_worker,null);
  assert.deepEqual(value.ready,[]);
 },{worker:null});
});
