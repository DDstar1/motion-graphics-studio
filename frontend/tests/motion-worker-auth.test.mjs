import test from 'node:test';import assert from 'node:assert/strict';
import {authenticatedMotionWorker,motionInstanceApiKey,MotionWorkerAuthenticationError} from '../src/lib/motion-worker-auth.ts';
import {allocateMotionWorker} from '../src/lib/motion-worker-allocation.ts';
const worker={id:7,label:'clipweave-motion:12',status:'running',url:'http://owned-worker:8000',apiKey:'instance-key'};
const service={ok:true,service:'motion-graphics-worker-vast'};
test('Vast environment parsing accepts structured inventory values without executing shell text',()=>{
 assert.equal(motionInstanceApiKey([['MOTION_WORKER_API_KEY','instance-key']]),'instance-key');
 assert.equal(motionInstanceApiKey({MOTION_WORKER_API_KEY:'instance-key'}),'instance-key');
 assert.equal(motionInstanceApiKey(JSON.stringify([['MOTION_WORKER_API_KEY','instance-key']])),'instance-key');
 assert.equal(motionInstanceApiKey('$(cat secrets)'),undefined);assert.equal(motionInstanceApiKey({MOTION_WORKER_API_KEY:'bad\nvalue'}),undefined);
});
test('the configured owned-instance key is used rather than a stale endpoint key',async()=>{
 const calls=[];const result=await authenticatedMotionWorker(worker,'endpoint-key',async(url,options)=>{calls.push({url,key:options?.headers?.Authorization});return Response.json(service);});
 assert.deepEqual(result,{url:worker.url,key:'instance-key'});assert.equal(calls[1].key,'Bearer instance-key');assert.match(calls[1].url,/readyz$/);assert.equal(calls.length,2);
});
test('legacy workers prove authentication with a read-only missing-job request',async()=>{
 const methods=[];const result=await authenticatedMotionWorker(worker,'endpoint-key',async(url,options)=>{
  methods.push(options?.method??'GET');if(url.endsWith('/healthz'))return Response.json(service);if(url.endsWith('/readyz'))return Response.json({detail:'Not Found'},{status:404});
  assert.equal(options.headers.Authorization,'Bearer instance-key');return Response.json({detail:'Job not found'},{status:404});
 });assert.equal(result.key,'instance-key');assert.deepEqual(methods,['GET','GET','GET']);
});
test('a successful public health check cannot hide rejected credentials',async()=>{
 const calls=[];await assert.rejects(authenticatedMotionWorker(worker,'endpoint-key',async(url,options)=>{calls.push(options?.headers?.Authorization);return url.endsWith('/healthz')?Response.json(service):Response.json({detail:'Unauthorized'},{status:401});}),MotionWorkerAuthenticationError);
 assert.deepEqual(calls,[undefined,'Bearer instance-key','Bearer endpoint-key']);
});
test('a generic missing route is not accepted as authenticated readiness',async()=>{
 const result=await authenticatedMotionWorker(worker,'endpoint-key',async url=>url.endsWith('/healthz')?Response.json(service):Response.json({detail:'Not Found'},{status:404}));assert.equal(result,null);
});
test('the endpoint key remains a compatibility fallback when instance inventory has no key',async()=>{
 const result=await authenticatedMotionWorker({...worker,apiKey:undefined},'endpoint-key',async(url,options)=>{if(!url.endsWith('/healthz'))assert.equal(options.headers.Authorization,'Bearer endpoint-key');return Response.json(service);});assert.equal(result.key,'endpoint-key');
});
test('workers from a different service and transport failures are not selected',async()=>{
 assert.equal(await authenticatedMotionWorker(worker,'endpoint-key',async()=>Response.json({ok:true,service:'unrelated'})),null);
 assert.equal(await authenticatedMotionWorker(worker,'endpoint-key',async()=>{throw Error('offline')}),null);
});
test('authentication rejection does not rent or destroy an existing worker and releases the lease',async()=>{
 let released=false;const never=()=>{throw Error('Must not rent, destroy, or change a worker');};
 const io={claim:async()=>({instance_id:7,rental_pending:false,save:never,release:async()=>{released=true;}}),list:async()=>[worker],healthy:instance=>authenticatedMotionWorker(instance,'endpoint-key',async url=>url.endsWith('/healthz')?Response.json(service):Response.json({detail:'Unauthorized'},{status:401})),rent:never,destroy:never,now:()=>0,sleep:never};
 await assert.rejects(allocateMotionWorker(io,worker.label),MotionWorkerAuthenticationError);assert.equal(released,true);
});
