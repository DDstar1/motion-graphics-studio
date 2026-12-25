import { safeVastOperationError } from '../src/lib/vast-operation-error.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { routeManagedVolumeWorker as actualRouteManagedVolumeWorker, managedTemplateEnvironment, managedVolumeAttachment, managedTemporaryStorage, managedDockerLaunchFailure, confirmedRateCents } from '../src/lib/server/vast-managed-volume-worker.ts';
const routeManagedVolumeWorker = (config, demand, choose) => actualRouteManagedVolumeWorker(config, demand, choose, { handlerSource: async () => ({ url: 'https://private-source.test/handler?signature=private', sha256: '0'.repeat(64) }) });
const config = { profile: 'standard', endpointId: 38350, endpointName: 'clipweave-minimax-h3', workerLabelPrefix: 'clipweave-minimax-h3:38350:', activeMaxWorkers: 1 };
const volume = { id: 77, machineId: 7, sizeGb: 80, label: 'clipweave_h3_models_standard_m7', profile: 'standard', storageHourlyUsd: .003 };
const choice = { offer: { id: 123, machine_id: 7, dph_total: .2 }, volume, templateHash: 'template', groupId: 48221 };
async function fixture(run, options = {}) {
  const original = globalThis.fetch, previous = { ...process.env };
  Object.assign(process.env, { VASTAI_API_KEY: 'test', NEXT_PUBLIC_SUPABASE_URL: 'https://managed.test', SUPABASE_SERVICE_ROLE_KEY: 'test' });
  const value = { workers: [], state: {}, calls: [], starts: [], creates: [], volumeReadsAfterCreate: 0, attached: true, removed: [], events: [], assigned: [], ...options };
  globalThis.fetch = async (url, init = {}) => {
    const request = url instanceof Request ? url : null, target = new URL(request?.url ?? url);
    const method = init.method ?? request?.method ?? 'GET';
    const raw = init.body ?? (request && method !== 'GET' ? await request.text() : null), body = raw ? JSON.parse(raw) : null;
    value.calls.push({ path: target.pathname, method });
    if (target.hostname === 'managed.test') {
      if (target.pathname === '/rest/v1/comfyTR_vast_worker_events') { value.events.push(body); return Response.json({}); }
      if (target.pathname === '/rest/v1/comfyTR_gpu_rentals') return Response.json({status:'active',current_job:'confirmed-job'});
      if (target.pathname === '/rest/v1/rpc/comfyTR_confirm_gpu_allocation') {value.confirmed=body;return Response.json(null);}
      if (target.pathname === '/rest/v1/comfyTR_render_jobs') return Response.json(value.assigned);
      if (target.pathname === '/rest/v1/comfyTR_vast_worker_recovery') return Response.json(value.recoveries ?? []);
      assert.equal(target.pathname, '/rest/v1/comfyTR_vast_startup_watchdog');
      if (body?.state) value.state = structuredClone(body.state);
      return Response.json(target.searchParams.has('select') ? { state: value.state, profile: 'standard' } : null);
    }
    if (target.pathname === '/api/v1/instances/') return Response.json({ instances: value.workers, next_token: null });
    if (target.pathname === '/api/v0/volumes') {
      if (value.creates.length) value.volumeReadsAfterCreate++;
      if(value.volumeInventoryUnavailable)return Response.json({error:'unavailable'},{status:503});
      if(value.volumeRows)return Response.json({volumes:value.volumeRows(value)});
      return Response.json({ volumes: [{ id: 77, machine_id: 7, label: volume.label, disk_space: 80,
        instances: value.attached && value.workers.length ? [501] : [], storage_total_cost: .003, status: 'created' }] });
    }
    if (target.pathname.includes('/endptjobs/')) {
      assert.equal(body.max_workers, 0); assert.equal(body.endpoint_state, 'suspended');
      return Response.json({ success: true });
    }
    if (target.pathname === '/api/v0/users/current/') return Response.json({ credit: value.credit ?? 10 });
    if (target.pathname === '/api/v0/bundles/') { value.lastQuote=body;return Response.json({ offers: [choice.offer] }); }
    if (target.pathname === '/api/v0/template/') return Response.json({ templates: [{ hash_id: 'template', image: 'image@sha256:pinned',
      env: '-p 18290:18290 -e CLIPWEAVE_WORKER_SECRET=test -e CLIPWEAVE_WORKER_TLS_CERT_B64=cert -e CLIPWEAVE_WORKER_TLS_KEY_B64=key -v V.77:/data',
      onstart: 'exec bash /vast-start.sh' }] });
    if (target.pathname === '/api/v0/asks/123/') {
      value.creates.push(body);
      if (value.createTimeout) throw new TypeError('Fixture timeout');
      if (value.createStatus) return Response.json({ msg: 'Offer unavailable' }, { status: value.createStatus });
      value.workers = [{ id: 501, machine_id: 7, disk_space:body.disk, label: body.label, actual_status: value.startsImmediately ? 'running' : 'exited', intended_status: value.startsImmediately ? 'running' : 'stopped' }];
      return Response.json({ success: !value.falseSuccess, new_contract: 501 });
    }
    if (target.pathname === '/api/v0/instances/499/') {
      if (method === 'GET') return Response.json({ instances: value.workers.find(w=>w.id===499)??null });
      if (method === 'DELETE') { value.removed.push(499);value.workers=value.workers.filter(w=>w.id!==499);return Response.json({success:true}); }
    }
    if (target.pathname === '/api/v0/instances/501/') {
      if (method === 'GET') return Response.json({ instances: value.workers[0] });
      if(value.creates[0]?.volume_info)assert.ok(value.volumeReadsAfterCreate > 0, 'Read actual attachment before the first start');
      if (body.state === 'running'&&value.creates[0]?.volume_info) assert.equal(value.attached, true, 'A missing mount cannot start a GPU');
      value.starts.push(body); value.workers[0].actual_status = body.state === 'running' ? 'running' : 'exited'; value.workers[0].intended_status = body.state;
      return Response.json({ success: true });
    }
    throw new Error('Unexpected operation '+method+' '+target.pathname);
  };
  try { await run(value); } finally { globalThis.fetch = original; for (const k of Object.keys(process.env)) if (!(k in previous)) delete process.env[k]; Object.assign(process.env, previous); }
}

test('template parsing preserves quoted values and port mappings without executing them', () => {
  assert.deepEqual(managedTemplateEnvironment('-e MESSAGE="hello $world" -p 18290:18290 -v V.77:/data'), { MESSAGE: 'hello $world', '-p 18290:18290': '1' });
  for (const input of ['-e "broken', '-v V.77:/foreign', '-e BROKEN', '-p invalid']) assert.throws(() => managedTemplateEnvironment(input));
});
test('allocation creates stopped, confirms the real volume, then starts once', async () => fixture(async value => {
  await routeManagedVolumeWorker(config, 1, async () => choice);
  assert.equal(value.creates.length, 1);
  assert.equal(value.creates[0].target_state, 'stopped');
  assert.deepEqual(value.creates[0].volume_info, { create_new: false, volume_id: 77, mount_path: '/data' });
  assert.equal(value.creates[0].env.CLIPWEAVE_MANAGED_VOLUME_WORKER, 'true');
  assert.equal(Object.keys(value.creates[0].env).some(k => k.startsWith('-v ')), false);
  assert.match(value.creates[0].onstart, /mountpoint -q \/data/);
  assert.deepEqual(value.starts, [{ state: 'running' }]);
}));
test('an unattached contract stays stopped instead of pulling an image', async () => fixture(async value => {
  const result = await routeManagedVolumeWorker(config, 1, async () => choice);
  assert.equal(result.diagnostic, 'model_volume_missing');
  assert.equal(value.creates[0].target_state, 'stopped');
  assert.deepEqual(value.starts, []);
}, { attached: false }));
test('an uncertain create is not rented again on a retry', async () => fixture(async value => {
  await assert.rejects(routeManagedVolumeWorker(config, 1, async () => choice));
  assert.equal(value.state.managedAllocation.attempted, true);
  await routeManagedVolumeWorker(config, 1, async () => { throw new Error('Must reconcile before choosing or buying storage'); });
  assert.equal(value.creates.length, 1);
  assert.deepEqual(value.starts, []);
}, { createTimeout: true }));
test('GPU/volume machine mismatch is rejected before rental', async () => fixture(async value => {
  await assert.rejects(routeManagedVolumeWorker(config, 1, async () => ({ ...choice, offer: { id: 123, machine_id: 8 } })), /different machines/);
  assert.deepEqual(value.creates, []);
}));
test('attachment requires the actual worker ID, machine, size and fidelity', () => {
  const worker = { id: 501, machine_id: 7 };
  const row = { id: 77, machine_id: 7, label: volume.label, disk_space: 80, status: 'in-use', instances: [501] };
  assert.equal(managedVolumeAttachment(worker, [row], config)?.id, 77);
  for (const extra of [{ instances: [] }, { status: 'offline' }, { machine_id: 8 }, { disk_space: 40 }, { label: 'another-cache' }]) assert.equal(managedVolumeAttachment(worker, [{ ...row, ...extra }], config), null);
});

test('a confirmed expired offer releases the create intent for a fresh retry', async () => fixture(async value => {
  await assert.rejects(routeManagedVolumeWorker(config, 1, async () => choice));
  assert.equal(value.state.managedAllocation, undefined);
  value.createStatus = 0;
  await routeManagedVolumeWorker(config, 1, async () => choice);
  assert.equal(value.creates.length, 2);
  assert.equal(value.starts.length, 1);
}, { createStatus: 410 }));
test('provider success=false with a real contract is reconciled by reading its attachment', async () => fixture(async value => {
  await routeManagedVolumeWorker(config, 1, async () => choice);
  assert.equal(value.state.managedAllocation.instanceId, 501);
  assert.equal(value.creates.length, 1);
  assert.equal(value.starts.length, 0);
}, { falseSuccess: true, startsImmediately: true }));
test('a provider that ignores the initial stopped state is stopped if the attachment is missing', async () => fixture(async value => {
  const result = await routeManagedVolumeWorker(config, 1, async () => choice);
  assert.equal(result.diagnostic, 'model_volume_missing');
  assert.deepEqual(value.starts, [{ state: 'stopped' }]);
}, { startsImmediately: true, attached: false }));
test('the bundled private bootstrap source matches the reviewed worker file', async () => {
  const { readFileSync } = await import('node:fs');
  const { MANAGED_VAST_HANDLER_SOURCE } = await import('../src/lib/server/managed-vast-handler-source.ts');
  assert.equal(MANAGED_VAST_HANDLER_SOURCE.replaceAll('\r\n', '\n'), readFileSync(new URL('../../workers/video-render/vast_handler.py', import.meta.url), 'utf8').replaceAll('\r\n', '\n'));
});

test('an empty GPU balance fails before selecting or purchasing storage', async () => fixture(async value => {
  await assert.rejects(routeManagedVolumeWorker(config, 1, async () => { throw new Error('Must not allocate storage with no credit'); }), error => safeVastOperationError(error).error_code === 'INSUFFICIENT_GPU_CREDIT');
  assert.deepEqual(value.creates, []);
  assert.deepEqual(value.starts, []);
}, { credit: 0 }));

const fatalWorker = { id:499,machine_id:9,label:config.workerLabelPrefix+'managed-volume:failed',actual_status:'loading',intended_status:'running',status_msg:"docker: invalid hostPort: -1\nRun 'docker create --help' for more information" };
test('Docker port rejection is detected only before startup, never from a running worker or download progress',()=>{
 assert.equal(managedDockerLaunchFailure(fatalWorker),true);
 for(const extra of [{actual_status:'running'},{status_msg:'Downloading 1GB / 3GB'},{status_msg:'CUDA out of memory'}])assert.equal(managedDockerLaunchFailure({...fatalWorker,...extra}),false);
});
test('a host that cannot create the container (missing CDI GPU) counts as a launch failure',()=>{
 const cdi={...fatalWorker,actual_status:'created',status_msg:'Error response from daemon: failed to create task for container: failed to create shim task: OCI runtime create failed: could not apply required modification to OCI specification: error modifying OCI spec: failed to inject CDI devices: unresolvable CDI devices D.1b51/gpu=2'};
 assert.equal(managedDockerLaunchFailure(cdi),true);
 assert.equal(managedDockerLaunchFailure({...cdi,actual_status:'running'}),false);
 assert.equal(managedDockerLaunchFailure({...cdi,status_msg:''}),false);
 // Vast later stops retrying and replaces the error; the container still never ran.
 assert.equal(managedDockerLaunchFailure({...cdi,intended_status:'stopped',status_msg:'retries exceeded'}),true);
 assert.equal(managedDockerLaunchFailure({...cdi,actual_status:'exited',intended_status:'stopped',status_msg:'retries exceeded'}),false);
});
test('a verified unassigned Docker launch failure removes only the GPU, records its host and retries on a later poll',async()=>fixture(async value=>{
 const result=await routeManagedVolumeWorker(config,1,async()=>{throw Error('Do not rent in the cleanup transaction');});
 assert.equal(result.diagnostic,'worker_launch_failed');assert.deepEqual(value.removed,[499]);assert.equal(value.state.managedAllocation,undefined);
 assert.equal(value.state.managedLaunchFailures.length,1);assert.equal(value.events[0].details.machine_id,9);
 assert.equal(value.calls.some(call=>call.method==='DELETE'&&call.path.includes('volumes')),false);
 await routeManagedVolumeWorker(config,1,async()=>choice);assert.equal(value.creates.length,1);assert.equal(value.creates[0].volume_info.volume_id,77);
},{workers:[{...fatalWorker}],state:{managedAllocation:{instanceId:499,attempted:true}}}));
test('an assigned render protects even a worker with a stale Docker error from automatic removal',async()=>fixture(async value=>{
 const result=await routeManagedVolumeWorker(config,1,async()=>{throw Error('Protected');});assert.equal(result.diagnostic,'worker_launch_assigned');assert.deepEqual(value.removed,[]);assert.deepEqual(value.creates,[]);
},{workers:[{...fatalWorker}],assigned:[{id:'active-render'}]}));
test('the third launch failure is cleaned up but bounded recovery prevents another rental',async()=>fixture(async value=>{
 const result=await routeManagedVolumeWorker(config,1,async()=>{throw Error('Budget exhausted');});assert.equal(result.diagnostic,'worker_launch_retry_limit');assert.deepEqual(value.removed,[499]);
 const again=await routeManagedVolumeWorker(config,1,async()=>{throw Error('No fourth rental');});assert.equal(again.diagnostic,'worker_launch_retry_limit');assert.deepEqual(value.creates,[]);
},{workers:[{...fatalWorker}],state:{managedLaunchFailures:[{instanceId:497,at:Date.now()},{instanceId:498,at:Date.now()}]}}));


test('selection receives the inventory refreshed under the allocation lease', async () => fixture(async value => {
  let selections = 0;
  await routeManagedVolumeWorker(config, 1, async inventory => {
    selections++;
    assert.deepEqual(inventory, value.workers);
    assert.equal(value.calls.filter(call => call.path === '/api/v1/instances/').length, 2);
    return choice;
  });
  assert.equal(selections, 1);
}));


test('a remembered failed machine cannot be rented again when selection history is unavailable', async () => fixture(async value => {
  const result = await routeManagedVolumeWorker(config, 1, async () => choice);
  assert.equal(result.diagnostic, 'offer_unavailable');
  assert.deepEqual(value.creates, []);
}, { state: { managedLaunchFailures: [{ instanceId: 499, machineId: 7, at: Date.now() }] } }));

test('temporary fallback rents a full disk without volume_info or a mount guard and starts once',async()=>fixture(async value=>{
 await routeManagedVolumeWorker(config,1,async()=>({...choice,volume:null,temporaryDiskGb:120}));
 assert.equal(value.creates.length,1);const create=value.creates[0];
 assert.equal(create.disk,120);assert.equal(Object.hasOwn(create,'volume_info'),false);
 assert.equal(create.env.CLIPWEAVE_MODEL_STORAGE,'temporary');
 assert.match(create.label,/managed-temporary:120:/);assert.doesNotMatch(create.onstart,/mountpoint -q \/data/);
 assert.match(create.onstart,/mkdir -p \/runpod-volume\/runpod-slim\/ComfyUI\/models/);
 assert.equal(value.lastQuote.allocated_storage,120);assert.equal(value.lastQuote.disk_space.gte,120);
 assert.deepEqual(value.starts,[{state:'running'}]);
},{volumeInventoryUnavailable:true}));
test('temporary startup refuses undersized disks and reconciles unknown rental outcomes without duplicate purchases',async()=>{
 await fixture(async value=>{
  await assert.rejects(routeManagedVolumeWorker(config,1,async()=>({...choice,volume:null,temporaryDiskGb:40})),/too small/);
  assert.equal(value.creates.length,0);
 });
 await fixture(async value=>{
  await assert.rejects(routeManagedVolumeWorker(config,1,async()=>({...choice,volume:null,temporaryDiskGb:120})));
  await routeManagedVolumeWorker(config,1,async()=>{throw Error('Must not purchase another worker');});
  assert.equal(value.creates.length,1);
 },{createTimeout:true});
});
test('temporary identity requires its managed label and enough actual disk for the profile',()=>{
 const worker={label:config.workerLabelPrefix+'managed-temporary:120:abcd1234',disk_space:120};
 assert.equal(managedTemporaryStorage(worker,config),true);
 assert.equal(managedTemporaryStorage({...worker,disk_space:40},config),false);
 assert.equal(managedTemporaryStorage({...worker,label:config.workerLabelPrefix+'managed-volume:77:abcd1234'},config),false);
 assert.equal(managedTemporaryStorage(worker,{...config,profile:'enhanced'}),false);
});

test('ready temporary workers route without a volume listing and require matching storage health',async()=>fixture(async value=>{
 let checks=0;
 const result=await actualRouteManagedVolumeWorker(config,1,async()=>{throw Error('Existing capacity must be reused');},{healthRequest:async()=>{checks++;return{protocol:2,managed_volume:true,profile:'standard',storage_mode:'temporary',ready:true,busy:false};}});
 assert.equal(result.worker.id,501);assert.equal(checks,1);assert.equal(value.creates.length,0);
 assert.equal(value.calls.some(call=>call.path==='/api/v0/volumes'),false);
 const mismatch=await actualRouteManagedVolumeWorker(config,1,async()=>{throw Error('Must not buy');},{healthRequest:async()=>({protocol:2,managed_volume:true,profile:'standard',storage_mode:'persistent',ready:true,busy:false})});
 assert.equal(mismatch.worker,null);assert.equal(mismatch.diagnostic,'worker_protocol_mismatch');
},{workers:[{id:501,machine_id:7,label:config.workerLabelPrefix+'managed-temporary:120:abcd1234',disk_space:120,actual_status:'running',intended_status:'running',public_ipaddr:'worker.test',ports:{'18290/tcp':[{HostPort:'443'}]}}],volumeInventoryUnavailable:true}));

test('quarantined A never routes to B and remains counted; healthy C stays available',async()=>fixture(async value=>{
 const unhealthy={id:501,machine_id:7,label:config.workerLabelPrefix+'managed-temporary:120:abcd1234',disk_space:120,actual_status:'running',intended_status:'running',public_ipaddr:'worker.test',ports:{'18290/tcp':[{HostPort:'443'}]}};
 value.workers=[unhealthy];value.recoveries=[{instance_id:501}];
 const blocked=await actualRouteManagedVolumeWorker(config,1,async()=>{throw Error('Must not rent above cap');},{healthRequest:async()=>{throw Error('Quarantined worker must not receive requests');}});
 assert.equal(blocked.diagnostic,'worker_recovering');assert.equal(blocked.worker,null);assert.deepEqual(value.creates,[]);
 value.workers.push({...unhealthy,id:502,public_ipaddr:'healthy.test'});
 const healthy=await actualRouteManagedVolumeWorker({...config,activeMaxWorkers:2},2,async()=>{throw Error('Use healthy worker');},{healthRequest:async()=>({protocol:2,managed_volume:true,profile:'standard',storage_mode:'temporary',ready:true,busy:false,capabilities:['attempt_fencing']})});
 assert.equal(healthy.worker.id,502);assert.deepEqual(healthy.workerCapabilities,['attempt_fencing']);
}));

test('unresponsive and recovering workers have explicit routing diagnostics',async()=>fixture(async value=>{
 value.workers=[{id:501,machine_id:7,label:config.workerLabelPrefix+'managed-temporary:120:abcd1234',disk_space:120,actual_status:'running',intended_status:'running',public_ipaddr:'worker.test',ports:{'18290/tcp':[{HostPort:'443'}]}}];
 for(const [state,reason]of[[{ready:false,busy:true},'worker_unresponsive'],[{ready:false,busy:true,recovering:true},'worker_recovering']]) {
  const result=await actualRouteManagedVolumeWorker(config,1,async()=>{throw Error('Must preserve cap');},{healthRequest:async()=>({protocol:2,managed_volume:true,profile:'standard',storage_mode:'temporary',...state})});assert.equal(result.diagnostic,reason);
 }
}));

test('Fast and Slow reuse workers from their own lanes at the same render fidelity',async()=>fixture(async value=>{
 const slow={id:501,machine_id:7,label:config.workerLabelPrefix+'managed-temporary:120:abcd1234',disk_space:120,actual_status:'running',intended_status:'running',public_ipaddr:'slow.test',ports:{'18290/tcp':[{HostPort:'443'}]}};
 value.workers=[slow,{...slow,id:502,machine_id:8,label:slow.label+':fast',public_ipaddr:'fast.test'}];
 for (const fast of [true,false]) {
  const ready=await actualRouteManagedVolumeWorker(config,1,async()=>{throw Error('Reuse existing capacity');},{
   fast,healthRequest:async url=>{
    assert.equal(new URL(url).hostname,fast?'fast.test':'slow.test');
    return {protocol:2,managed_volume:true,profile:'standard',storage_mode:'temporary',ready:true,busy:false};
   },
  });
  assert.equal(ready.worker.id,fast?502:501);
 }
 assert.deepEqual(value.creates,[]);
}));

test('the confirmed GPU rate never rounds above the quoted price',()=>{
 for(const dph of [0.9703555555555555,0.5955555555555555,0.5331555555555556,0.2,0.61]){
  const rate=confirmedRateCents(dph);
  assert.ok(rate<=dph*100,`${dph}: ${rate}`);
  assert.ok(dph*100-rate<1e-7,`${dph}: ${rate}`);
 }
 assert.equal(confirmedRateCents(0.9703555555555555),97.03555555);
});
test('a confirmed rental creates a private worker and preserves the model volume',async()=>fixture(async value=>{
 const rentalId='test-rental';
 const owned={...config,workerLabelPrefix:'clipweave-rental:'+rentalId+':'};
 await actualRouteManagedVolumeWorker(owned,1,async()=>choice,{rentalId,handlerSource:async()=>({url:'https://private-source.test/handler',sha256:'0'.repeat(64)})});
 assert.match(value.creates[0].label,/^clipweave-rental:test-rental:managed-volume:77:/);
 assert.deepEqual(value.creates[0].volume_info,{create_new:false,volume_id:77,mount_path:'/data'});
 assert.deepEqual(value.confirmed,{rental_uuid:rentalId,rate_cents:20});
 assert.equal(value.calls.some(c=>c.path.includes('/endptjobs/')),false);
 assert.deepEqual(value.starts,[{state:'running'}]);
}));

test('a software-volume worker mounts 12 GB at /data but keeps models on full temporary disk', async () => fixture(async value => {
  const runtimeVolume = { id: 88, machineId: 7, sizeGb: 12, label: 'clipweave_runtime_m7', profile: 'standard', storageHourlyUsd: .003, kind: 'runtime' };
  await routeManagedVolumeWorker(config, 1, async () => ({ ...choice, volume: runtimeVolume, temporaryDiskGb: 120 }));
  assert.equal(value.creates.length, 1);
  const created = value.creates[0];
  assert.equal(created.disk, 120);
  assert.deepEqual(created.volume_info, { create_new: false, volume_id: 88, mount_path: '/data' });
  assert.equal(created.env.CLIPWEAVE_MODEL_STORAGE, 'temporary');
  assert.match(created.onstart, /^export CLIPWEAVE_RUNTIME_PERSISTENT=1 CLIPWEAVE_RUNTIME_CACHE_ROOT=\/data\/\.clipweave-runtime/);
  assert.doesNotMatch(created.onstart, /ln -sfn \/data/);
  assert.match(created.label, /managed-temporary:120:[a-f0-9]{8}:rv88$/);
  assert.equal(managedTemporaryStorage({ label: created.label, disk_space: 120 }, config), true);
}, { volumeRows: value => [{ id: 88, machine_id: 7, label: 'clipweave_runtime_m7', disk_space: 12,
  instances: value.workers.length ? [501] : [], storage_total_cost: .003, status: 'created' }] }));

test('a software volume over $3 a month is not mounted', async () => fixture(async value => {
  const runtimeVolume = { id: 88, machineId: 7, sizeGb: 12, label: 'clipweave_runtime_m7', profile: 'standard', storageHourlyUsd: .003, kind: 'runtime' };
  await routeManagedVolumeWorker(config, 1, async () => ({ ...choice, volume: runtimeVolume, temporaryDiskGb: 120 }));
  assert.equal(value.creates.length, 0);
}, { volumeRows: () => [{ id: 88, machine_id: 7, label: 'clipweave_runtime_m7', disk_space: 12,
  instances: [], storage_total_cost: 3.01 / 744, status: 'created' }] }));
