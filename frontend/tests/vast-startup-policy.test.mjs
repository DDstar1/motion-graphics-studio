import test from 'node:test';
import assert from 'node:assert/strict';
import {observeStartup,startupAction,vastSearchParams,applyRenderHostLimits,workerQualityFilters} from '../src/lib/vast-startup-policy.ts';

test('ordinary searches use community-eligible hosts and enforce the 32 GB VRAM floor',()=>{
 const standard=applyRenderHostLimits({total_flops:{gte:35},gpu_ram:{gte:24000},cuda_max_good:{gte:12.8}},'standard');
 assert.deepEqual(standard.total_flops,{gte:40});
 assert.deepEqual(standard.dph_total,{lte:1.00});
 assert.deepEqual(standard.gpu_ram,{gte:32000});
 assert.equal(standard.datacenter,undefined);
 assert.deepEqual(standard.cuda_max_good,{gte:12.8});
 const enhanced=applyRenderHostLimits({total_flops:{gte:40}},'enhanced');
 assert.deepEqual(enhanced.total_flops,{gte:40});
 assert.equal(enhanced.datacenter,undefined);
});

test('only new completed layers reset the stall timer; retry text and repeated logs do not',()=>{
 const first=observeStartup(undefined,'abcdef123456: Pull complete',0);
 const retries=observeStartup(first,'abcdef123456: Pull complete\n111111111111: Retrying in 1 second',900000);
 assert.equal(retries.lastProgress,0);
 assert.equal(startupAction('loading',retries,0,299999),'progressing');
 assert.equal(startupAction('loading',retries,0,300000),'stalled');
 assert.equal(startupAction('loading',retries,0,599999),'stalled');
 assert.equal(startupAction('loading',retries,0,600000),'replace');
 const progress=observeStartup(retries,'222222222222: Download complete',900001);
 assert.equal(startupAction('loading',progress,0,900001),'progressing');
 assert.equal(startupAction('running',retries,0,999999),'ignore');
 assert.equal(startupAction('loading',retries,2,999999),'exhausted');
});
test('host exclusions preserve hardware and price restrictions with API RAM units converted',()=>{
 const query=vastSearchParams({gpu_ram:{gte:80000},cpu_ram:{gte:96000},dph_total:{lte:'1.20'},machine_id:{notin:[135476]},verified:{eq:true}});
 assert.match(query,/gpu_ram >= 80/);
 assert.match(query,/cpu_ram >= 96/);
 assert.match(query,/dph_total <= "1.20"/);
 assert.match(query,/machine_id notin \[135476\]/);
 assert.match(query,/verified = true/);
});

test('increasing image layer bytes reset the watchdog; repeated bytes do not',()=>{
 const first=observeStartup(undefined,'abcdef123456: Downloading [=>] 10MB/100MB',0);
 const next=observeStartup(first,'abcdef123456: Downloading [=>] 20MB/100MB',400000);
 assert.equal(next.lastProgress,400000);
 assert.equal(observeStartup(next,'abcdef123456: Downloading [=>] 20MB/100MB',500000).lastProgress,400000);
});

test('repeated registry failures replace sooner, but duplicate polls and fresh progress are safe',()=>{
 const failure='Error response from daemon: Get "https://ghcr.io/token": Client.Timeout exceeded while awaiting headers';
 const first=observeStartup(undefined,failure,0);
 const same=observeStartup(first,failure,120000);
 assert.equal(same.registryFailures,1);
 assert.equal(startupAction('loading',same,0,120000),'progressing');
 const repeated=observeStartup(same,[failure,failure,failure].join('\n'),120000);
 assert.equal(startupAction('loading',repeated,0,119999),'progressing');
 assert.equal(startupAction('loading',repeated,0,120000),'replace');
 assert.equal(startupAction('loading',repeated,2,120000),'exhausted');
 assert.equal(startupAction('running',repeated,0,120000),'ignore');
 const progress=observeStartup(repeated,[failure,failure,failure,'abcdef123456: Downloading 30MB/100MB'].join('\n'),120001);
 assert.equal(startupAction('loading',progress,0,240001),'progressing');
 const auth=observeStartup(undefined,Array(3).fill('registry authentication required: unauthorized').join('\n'),0);
 assert.equal(startupAction('loading',auth,0,120000),'replace');
});

test('explicit current disk-full errors bypass stall timers, but never running-worker protection',()=>{
 const observation=observeStartup(undefined,'',0,'failed to copy: no space left on device');
 assert.equal(startupAction('loading',observation,0,0),'replace');
 assert.equal(startupAction('loading',observation,2,0),'exhausted');
 assert.equal(startupAction('running',observation,0,0),'ignore');
 const recovered=observeStartup(observation,'abcdef123456: Downloading 30MB/100MB',1,'Downloading');
 assert.equal(startupAction('loading',recovered,0,1),'progressing');
});

test('repeated Docker retries require confirmation and new bytes cancel replacement', () => {
  const retry = 'abcdef123456: Retrying in 2 seconds';
  const first = observeStartup(undefined, retry, 0, retry);
  const check = observeStartup(first, retry, 180000, retry);
  assert.equal(startupAction('loading', check, 0, 209999), 'progressing');
  const confirmed = observeStartup(check, retry, 210000, retry);
  assert.equal(startupAction('loading', confirmed, 0, 210000), 'replace');
  const moving = observeStartup(check, 'abcdef123456: Downloading 5MB/10MB', 210000, retry);
  assert.equal(startupAction('loading', moving, 0, 210000), 'progressing');
});

test('the saved worker-group search cannot keep the old 0.99 reliability floor',()=>{
 // Shape and string values as stored by the live Standard worker group on 2026-12-18.
 const saved={reliability:{gte:'0.99'},inet_down:{gte:'500'},inet_up:{gte:'100'},disk_bw:{gte:'500'},direct_port_count:{gte:'3'},total_flops:{gte:'35'}};
 const query=applyRenderHostLimits({...saved,...workerQualityFilters(saved)},'standard');
 assert.deepEqual(query.reliability,{gte:0.95});
 assert.deepEqual(query.total_flops,{gte:40});
 assert.equal(query.inet_down.gte,500);
 assert.equal(workerQualityFilters({reliability:{gte:0.5}}).reliability.gte,0.95);
 assert.match(vastSearchParams(query),/reliability >= 0\.95 /);
});
