import test from 'node:test';
import assert from 'node:assert/strict';
import {allocateMotionWorker, motionRentalBody, MotionRentalRejected} from '../src/lib/motion-worker-allocation.ts';
const label='clipweave-motion:12';
function fake(overrides={}) {
 const state={instance_id:null,rental_pending:false};let locked=false,clock=0;
 const counters={rents:0,deletes:0};let instances=[];
 const io={
  async claim(){if(locked)return null;locked=true;return {...state,
   async save(id,pending){state.instance_id=id;state.rental_pending=pending},async release(){locked=false}}},
  async list(){return instances},async healthy(){return true},
  async rent(){counters.rents++;instances=[{id:7,label,status:'running',url:'http://worker:123'}];return 7},
  async destroy(id){assert.equal(id,7);counters.deletes++;instances=[]},
  now:()=>clock,sleep:async ms=>{clock+=ms;await new Promise(r=>setImmediate(r))},...overrides
 };
 return {io,counters,state,setInstances:a=>instances=a};
}
test('separate callers share the endpoint lease and rent only once',async()=>{
 const f=fake();const results=await Promise.all([allocateMotionWorker(f.io,label),allocateMotionWorker(f.io,label)]);
 assert.deepEqual(results,['http://worker:123','http://worker:123']);assert.equal(f.counters.rents,1);
});
test('boot timeout destroys the new rental and clears the persisted instance',async()=>{
 const f=fake({healthy:async()=>false});await assert.rejects(allocateMotionWorker(f.io,label,16000),/within 3 minutes/);
 assert.equal(f.counters.deletes,1);assert.equal(f.state.instance_id,null);assert.equal(f.state.rental_pending,false);
});
test('cleanup errors retain the instance for reconciliation',async()=>{
 const f=fake({healthy:async()=>false,destroy:async()=>{throw Error('provider outage')}});
 await assert.rejects(allocateMotionWorker(f.io,label,16000),/cleanup could not be confirmed/);
 assert.equal(f.state.instance_id,7);
});
test('transport uncertainty blocks subsequent rentals instead of trying another offer',async()=>{
 let attempts=0;const f=fake({rent:async()=>{attempts++;throw Error('connection lost')}});
 await assert.rejects(allocateMotionWorker(f.io,label),/connection lost/);
 assert.equal(f.state.rental_pending,true);
 await assert.rejects(allocateMotionWorker(f.io,label),/unconfirmed outcome/);
 assert.equal(attempts,1);
});
test('definitively rejected rentals can retry later',async()=>{
 const f=fake({rent:async()=>{throw new MotionRentalRejected('no offers')}});
 await assert.rejects(allocateMotionWorker(f.io,label),/no offers/);assert.equal(f.state.rental_pending,false);
});
test('a ready worker from another endpoint is never reused',async()=>{
 const f=fake();f.setInstances([{id:20,label:'clipweave-motion:99',status:'running',url:'http://wrong:8'}]);
 assert.equal(await allocateMotionWorker(f.io,label),'http://worker:123');assert.equal(f.counters.rents,1);
});
test('a loading worker is awaited rather than duplicated',async()=>{
 const f=fake();let polls=0;
 f.io.list=async()=>[{id:20,label,status:++polls>1?'running':'loading',url:'http://existing:8'}];
 assert.equal(await allocateMotionWorker(f.io,label),'http://existing:8');assert.equal(f.counters.rents,0);
});
test('Vast rental publishes 8000 and launches the image application',()=>{
 const body=motionRentalBody(label,'test-key');assert.equal(body.env['-p 8000:8000'],'1');
 assert.equal(body.env.MOTION_WORKER_API_KEY,'test-key');assert.equal(body.runtype,'args');
 assert.deepEqual(body.args,['uvicorn','app.main:app','--host','0.0.0.0','--port','8000']);
});

test('inventory failure does not trigger a rental',async()=>{
 const f=fake({list:async()=>{throw Error('inventory unavailable')}});
 await assert.rejects(allocateMotionWorker(f.io,label),/inventory unavailable/);
 assert.equal(f.counters.rents,0);assert.equal(f.state.rental_pending,false);
});
test('cleanup cannot destroy an instance after the allocation lease is lost',async()=>{
 const f=fake({healthy:async()=>false});const claim=f.io.claim;
 f.io.claim=async()=>{
  const lease=await claim();const save=lease.save;let saves=0;
  lease.save=async(...args)=>{if(++saves>=2)throw Error('lease lost');return save(...args)};
  return lease;
 };
 await assert.rejects(allocateMotionWorker(f.io,label,16000),/cleanup could not be confirmed/);
 assert.equal(f.counters.deletes,0);
});
