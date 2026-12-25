import test from 'node:test';
import assert from 'node:assert/strict';
import {startupProgress,workerStartupProgress,queuedHandoffProgress,queuedAllocationFailureProgress} from '../src/lib/startup-progress.ts';
import {progressView} from '../src/lib/render-progress.ts';
test('runtime download and extraction are separate from model downloads and rendering',()=>{
 const parsed=startupProgress('[ClipWeave startup] {"stage":"runtime","runtime_phase":"downloading","percent":32.5}', 'running',0);
 assert.equal(progressView(parsed,new Date(0).toISOString(),0).label,'Preparing worker software');
 assert.equal(progressView(parsed,new Date(0).toISOString(),0).percentLabel,'Progress');
 const extracting=startupProgress('[ClipWeave startup] {"stage":"runtime","runtime_phase":"extracting","percent":100}', 'running',0);
 assert.equal(progressView(extracting,new Date(0).toISOString(),0).label,'Preparing worker software');
 assert.equal(progressView(extracting,new Date(0).toISOString(),0).percent,null);
 assert.equal(startupProgress('[ClipWeave startup] {"stage":"runtime","runtime_phase":"downloading","percent":999}', 'running',0).percent,undefined);
 const ready=startupProgress('[ClipWeave startup] {"stage":"runtime","runtime_phase":"ready"}', 'running',0);
 assert.equal(ready.stage,'runtime');
 assert.notEqual(ready.stage,'handoff');
 const models=startupProgress('[ClipWeave startup] {"stage":"runtime","runtime_phase":"ready"}\n[ClipWeave startup] {"stage":"downloading","model_index":1,"model_total":7}', 'running',0);
 assert.equal(models.stage,'downloading');
 assert.equal(workerStartupProgress(null,'running',parsed,1000).percent,undefined);
});
test('overlapped model prefetch and timing records never move progress ahead of the runtime',()=>{
 const logs=['[ClipWeave startup] {"stage":"runtime","runtime_phase":"downloading","percent":40}',
  '[ClipWeave timing] {"event":"model_transfer","source":"r2_prefetch","file":"model.safetensors","ok":true}',
  '[ClipWeave timing] {"event":"runtime_transfer_summary","seconds_93_to_done":2.1}',
  '[ClipWeave prefetch] stopped: OSError'].join('\n');
 const parsed=startupProgress(logs,'running',0);
 assert.equal(parsed.stage,'runtime');
 assert.equal(parsed.percent,40);
 const gated=startupProgress(logs+'\n[ClipWeave startup] {"stage":"runtime","runtime_phase":"ready"}\n[ClipWeave] Waiting for model prefetch to finish\n[ClipWeave startup] {"stage":"downloading","model_index":2,"model_total":7,"percent":50}','running',0);
 assert.equal(gated.stage,'downloading');
 assert.equal(gated.model_index,2);
 assert.equal(gated.percent,50);
});
test('model progress is validated and ready state supersedes downloads',()=>{
 const p=startupProgress('[ClipWeave startup] {"stage":"downloading","model_index":2,"model_total":5,"percent":30}', 'running',0);
 assert.equal(progressView(p,new Date(0).toISOString(),0).label,'Preparing models 0/5');
 assert.equal(startupProgress('[ClipWeave startup] {"stage":"downloading","model_index":2,"model_total":5,"percent":999}', 'running',0).percent,undefined);
 assert.equal(startupProgress('[ClipWeave startup] {"stage":"downloading","model_index":2,"model_total":5}\n[ClipWeave] Models ready', 'running',0).stage,'booting');
});
test('individual layer progress remains internal',()=>{
 const p=startupProgress('abcdef123456: Downloading [====>] 30MB/100MB','loading',0);
 assert.equal(p.percent,30);
 assert.equal(progressView(p,new Date(0).toISOString(),0).label,"Preparing worker image");
 assert.equal(progressView(p,new Date(0).toISOString(),0).percent,null);
 assert.equal(startupProgress('abcdef123456: Retrying in 2 seconds','loading',0).percent,undefined);
 assert.equal(startupProgress('','running',0),null);
});

test('ready workers do not leave queued users on an old model download',()=>{
 const ready=startupProgress('[ClipWeave startup] {"stage":"booting"}\n[ClipWeave startup] {"stage":"ready"}','running',0);
 assert.equal(ready.stage,'handoff');
 assert.equal(progressView(ready,new Date(0).toISOString(),0,'queued').label,'Connecting to GPU');
});

test('same-worker missing logs preserve handoff, but replacement does not inherit it',()=>{
 const ready=startupProgress('CLIPWEAVE_READY','running',0);
 for(const logs of [null,'']) {
  const preserved=workerStartupProgress(logs,'running',ready,1000);
  assert.equal(preserved.stage,'handoff');
  assert.equal(preserved.stale,true);
  assert.equal(progressView(preserved,new Date(0).toISOString(),1000,'queued').percent,null);
 }
 assert.equal(workerStartupProgress(null,'loading',null,1000).stage,'image');
 assert.equal(workerStartupProgress('','running',null,1000).stage,'starting');
 assert.equal(workerStartupProgress(null,'running',{...ready,stage:'image',percent:80},1000).stage,'starting');
 assert.equal(startupProgress('CLIPWEAVE_READY\n[ClipWeave startup] {"stage":"booting"}','running',1000).stage,'booting');
});

test('queued handoffs report current work without fake percentages or secrets',()=>{
 const downloading=startupProgress('[ClipWeave startup] {"stage":"downloading","model_index":4,"model_total":7,"percent":100}','running',0);
 for(const [reason,label] of [
  ['worker_health_failed','Connecting back to GPU'],
  ['worker_auth_not_configured','GPU connection configuration needs attention'],
  ['worker_profile_mismatch','GPU connection configuration needs attention'],
  ['worker_protocol_mismatch','GPU connection configuration needs attention'],
  ['worker_busy','Waiting for the GPU to finish its current job'],
 ]) {
  const p=queuedHandoffProgress(reason==='worker_health_failed'?{...downloading,stale:true}:downloading,{reason,secret:'do-not-display',code:'PRIVATE'},1000);
  const view=progressView(p,new Date(0).toISOString(),1000,'queued');
  assert.equal(view.label,label);
  assert.equal(view.percent,null);
  assert.equal(view.remainingSeconds,null);
  assert.ok(!JSON.stringify(p).includes('do-not-display'));
 }
 assert.equal(queuedHandoffProgress(downloading,{reason:'provider_not_ready'}),downloading);
 assert.equal(queuedHandoffProgress(null,{reason:'provider_not_ready'}),null);
});

test('model preparation shows how many of the worker models are ready',()=>{
 const logs=['[ClipWeave startup] {"stage":"downloading","model_index":7,"model_total":7}',
  '[ClipWeave] Downloaded from R2 in 44s: loras/a.safetensors','[ClipWeave] Downloaded from R2 in 48s: loras/b.safetensors',
  '[ClipWeave] Downloaded from R2 in 51s: vae/c.safetensors'].join('\n');
 assert.equal(progressView(startupProgress(logs,'running',0),new Date(0).toISOString(),0).label,'Preparing models 3/7');
 assert.equal(progressView({stage:'downloading',started_at:new Date(0).toISOString(),updated_at:new Date(0).toISOString()},new Date(0).toISOString(),0).label,'Preparing models');
});
test('individual model completion is not labelled whole-job completion',()=>{
 const progress=startupProgress('[ClipWeave startup] {"stage":"downloading","model_index":4,"model_total":5,"percent":100}','running',0);
 const view = progressView(progress,new Date(0).toISOString(),0);
 assert.equal(view.label,'Preparing models 0/5');
 assert.equal(view.percent,null);
 const stale=progressView({...progress,stale:true},new Date(0).toISOString(),0);
 assert.equal(stale.percent,null);
 assert.equal(stale.label,"Preparing models 0/5");
});

test('parallel model downloads report distinct completed files instead of the last finished file percentage',()=>{
 const logs=[
  '[ClipWeave] Model cached: vae/audio.safetensors',
  '[ClipWeave startup] {"stage":"downloading","model_index":1,"model_total":7}',
  '[ClipWeave startup] {"stage":"downloading","model_index":3,"model_total":7,"percent":100}',
  '[ClipWeave] Downloaded from R2 in 398s: vae/video.safetensors',
  '[ClipWeave] Downloaded from R2 in 398s: vae/video.safetensors',
 ].join('\n');
 const progress=startupProgress(logs,'running',0);
 const view=progressView(progress,new Date(0).toISOString(),0,'queued');
 assert.equal(view.label,'Preparing models 2/7');
 assert.equal(view.percent,null);
 assert.equal(view.remainingSeconds,null);
 const next=workerStartupProgress(logs+'\n[ClipWeave] Downloaded from HF in 150s: loras/turbo.safetensors','running',progress,5000);
 assert.equal(next.models_completed,3);
 assert.notEqual(next.startup_evidence,progress.startup_evidence);
 assert.equal(next.updated_at,new Date(5000).toISOString());
});

test('preparation and delivery do not invent completion percentages or countdowns',()=>{
 for (const stage of ['starting','loading','booting','finishing','saving']) {
  const view=progressView({stage,percent:100,started_at:new Date(0).toISOString(),updated_at:new Date(0).toISOString()},new Date(0).toISOString(),60000);
  assert.equal(view.percent,null,stage);
  assert.equal(view.remainingSeconds,null,stage);
 }
});

test('sampling percentages measure steps and do not imply video delivery',()=>{
 const progress={stage:'sampling',step:11,total:22,started_at:new Date(0).toISOString(),updated_at:new Date(100000).toISOString(),sampling_started_at:new Date(0).toISOString()};
 const view=progressView(progress,new Date(0).toISOString(),100000);
 assert.equal(view.percent,50);
 assert.equal(view.percentLabel,'Sampling');
 assert.equal(view.remainingSeconds,110);
 assert.equal(progressView({...progress,step:22},new Date(0).toISOString(),100000).remainingSeconds,null);
 assert.equal(progressView(progress,new Date(0).toISOString(),300000).remainingSeconds,null);
 assert.equal(progressView({...progress,stale:true},new Date(0).toISOString(),100000).percent,null);
 for (const step of [-1,23,NaN]) assert.equal(progressView({...progress,step},new Date(0).toISOString(),100000).percent,null);
});

test('completed and retrying image layers do not retain stale transfer percentages',()=>{
 for (const state of ['Download complete','Pull complete','Extracting','Retrying in 2 seconds']) {
  const p=startupProgress(`abcdef123456: Downloading [====>] 30MB/100MB\rabcdef123456: ${state}`,'loading',0);
  assert.equal(progressView(p,new Date(0).toISOString(),0).percent,null,state);
 }
 const p=startupProgress('abcdef123456: Downloading 30MB/100MB\rabcdef123456: Downloading 40MB/100MB','loading',0);
 assert.equal(p.percent,40);
});

test('a Docker startup rejection replaces stale image progress with an actionable retry label',()=>{
 const progress=queuedHandoffProgress({stage:'image',updated_at:new Date().toISOString(),started_at:new Date().toISOString()},{reason:'worker_launch_failed'});
 assert.equal(progress.handoff_status,'launch_error');assert.equal(progressView(progress,new Date().toISOString()).label,'Trying another GPU');
});

test('storage-budget waits show the real blocker without exposing provider errors',()=>{
 const at='2026-10-31T23:05:11Z';
 const result=queuedAllocationFailureProgress(new Error('No available model volume fits the shared monthly storage budget. Private provider detail.'),at,0);
 assert.equal(progressView(result,at,0).label,'Storage budget is blocking GPU allocation');
 assert.equal(JSON.stringify(result).includes('Private provider'),false);
 assert.equal(queuedAllocationFailureProgress(new Error('private provider failure'),at,0),null);
});

test('a cold worker keeps fresh startup progress while its health server is not yet listening',()=>{
 for(const stage of ['image','runtime','downloading','booting']){
  const progress={stage,started_at:new Date(0).toISOString(),updated_at:new Date(1000).toISOString(),percent:16.3};
  assert.equal(queuedHandoffProgress(progress,{reason:'worker_health_failed'},2000),progress);
  assert.equal(queuedHandoffProgress(progress,{reason:'worker_health_failed'},300000),progress); // a big model file is silent for minutes
  assert.equal(queuedHandoffProgress(progress,{reason:'worker_health_failed'},602000).handoff_status,'connection_retry');
  assert.equal(queuedHandoffProgress({...progress,stale:true},{reason:'worker_health_failed'},2000).handoff_status,'connection_retry');
 }
 const ready={stage:'handoff',started_at:new Date(0).toISOString(),updated_at:new Date(1000).toISOString()};
 assert.equal(queuedHandoffProgress(ready,{reason:'worker_health_failed'},2000).handoff_status,'connection_retry');
});

test('rereading a historical ready marker preserves its original age',()=>{
 const first=workerStartupProgress('Starting server\nCLIPWEAVE_READY','running',null,1000);
 const repeated=workerStartupProgress('Starting server\nCLIPWEAVE_READY\nWebsocket receive timed out. Still waiting...','running',first,3601000);
 assert.equal(repeated.updated_at,first.updated_at);
 assert.equal(repeated.started_at,first.started_at);
 assert.equal(repeated.startup_evidence,first.startup_evidence);
 assert.equal(repeated.stale,true);
});

test('only changed startup measurements advance progress, including after a log outage',()=>{
 const log=percent=>`[ClipWeave startup] {"stage":"downloading","model_index":2,"model_total":7,"percent":${percent}}`;
 const first=workerStartupProgress(log(20),'running',null,1000);
 const repeated=workerStartupProgress(log(20),'running',first,2000);
 assert.equal(repeated.updated_at,first.updated_at);
 const outage=workerStartupProgress(null,'running',repeated,3000);
 assert.equal(outage.percent,undefined);
 const restored=workerStartupProgress(log(20),'running',outage,4000);
 assert.equal(restored.updated_at,first.updated_at);
 const advanced=workerStartupProgress(log(21),'running',restored,5000);
 assert.equal(advanced.updated_at,new Date(5000).toISOString());
 assert.equal(advanced.started_at,first.started_at);
 assert.notEqual(advanced.startup_evidence,first.startup_evidence);
 assert.equal(advanced.stale,undefined);
});

test('failed worker diagnostics replace historical handoff with the actual blocker',()=>{
 const ready=startupProgress('CLIPWEAVE_READY','running',0);
 for(const [reason,label] of [
  ['worker_not_ready','Checking GPU readiness'],
  ['worker_unresponsive','Checking GPU readiness'],
  ['worker_quarantined','Preparing a GPU again'],
  ['worker_recovering','Preparing a GPU again'],
  ['worker_recovery_exhausted','GPU recovery limit reached · please retry later'],
 ]) {
  const result=queuedHandoffProgress(ready,{reason,secret:'private'},1000);
  assert.equal(progressView(result,new Date(0).toISOString(),1000).label,label);
  const repeated=queuedHandoffProgress(result,{reason},5000);
  assert.equal(repeated.updated_at,result.updated_at);
  assert.equal(JSON.stringify(result).includes('private'),false);
 }
});
test('no rentable GPU offer is shown as waiting',()=>{
  const now=Date.parse('2026-12-07T22:10:00Z');
  const progress=queuedHandoffProgress(null,{reason:'offer_unavailable'},now);
  assert.equal(progress.handoff_status,'no_gpu');
  assert.equal(progressView(progress,now).label,'Waiting for an available GPU');
});

test('preparing counts down the slowest active parallel transfer without exposing file details', () => {
 const start = new Date(0).toISOString();
 const logs = [
  '[ClipWeave startup] {"stage":"downloading","model_index":1,"model_total":3}',
  '[#a28334 1MiB/1GiB(1%) CN:16 DL:1MiB ETA:1h3m10s]',
  'a28334|OK  |  24MiB/s|/models/finished',
  '[ClipWeave] Downloaded from R2 in 78s: finished',
  '[#095c01 17GiB/19GiB(87%) CN:16 DL:57MiB ETA:42s]',
  '[#d721ae 14GiB/25GiB(56%) CN:16 DL:52MiB ETA:3m33s]',
 ].join('\n');
 const p=workerStartupProgress(logs,'running',null,0);
 assert.equal(p.model_eta_seconds,213);
 const view=progressView(workerStartupProgress(logs,'running',p,30000),start,30000);
 assert.equal(view.remainingSeconds,183);
 assert.equal(view.label,'Preparing models 1/3');
 assert.equal(view.percent,null);
 assert.equal(progressView({...p,stale:true},start,30000).remainingSeconds,null);
 assert.equal(progressView(p,start,180000).remainingSeconds,null);
 assert.equal(startupProgress(logs.replace('ETA:42s',''),'running',0).model_eta_seconds,undefined);
 assert.equal(startupProgress(logs+'\nd721ae|ERR | failed','running',0).model_eta_seconds,undefined);
 assert.equal(startupProgress(logs+'\n[ClipWeave] Models ready','running',0).model_eta_seconds,undefined);
});
