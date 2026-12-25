import test from 'node:test';
import assert from 'node:assert/strict';
import {standbyCostSample, estimateStandbyInterval, summarizeStandbyEvents, STANDBY_INTERVAL_MS} from '../src/lib/vast-standby-metrics.ts';

test('ten-minute cost samples exclude renders, transitions, unknown storage and scheduler gaps',()=>{
 assert.equal(STANDBY_INTERVAL_MS,600000);
 const running=standbyCostSample({actual_status:'running',dph_total:0.5},true,0);
 const next={...running,at:600000};
 assert.ok(Math.abs(estimateStandbyInterval(running,next).estimated_cost_usd-0.5/6)<1e-10);
 assert.equal(estimateStandbyInterval({...running,standby:false},next).estimated_cost_usd,null);
 assert.equal(estimateStandbyInterval(running,{...next,status:'stopped'}).estimated_cost_usd,null);
 assert.equal(estimateStandbyInterval(running,{...next,at:3600000}).unpriced_seconds,3600);
 const stopped=standbyCostSample({actual_status:'stopped',dph_total:0.5,disk_space:80},true,0);
 assert.equal(stopped.hourly,null,'Never bill the GPU quote as stopped storage');
 assert.equal(estimateStandbyInterval(stopped,{...stopped,at:600000}).unpriced_seconds,600);
 assert.equal(standbyCostSample({actual_status:'stopped',disk_space:80},true,0,'0.10').hourly,8/730);
 assert.equal(standbyCostSample({actual_status:'running',dph_total:null},true,0).hourly,null);
});
test('summary counts confirmed removals and separates resume from cold-start timing',()=>{
 const rows=[{event:'check_started',occurred_at:'2026-10-01T00:00:00Z'},{event:'check_completed',occurred_at:'2026-10-08T00:00:00Z'},{event:'replacement_requested'},{event:'worker_removed'},
 {event:'startup_worker_removed'},{event:'worker_ready',duration_ms:120000,details:{kind:'cold_start'}},
 {event:'worker_ready',duration_ms:240000,details:{kind:'cold_start'}},
 {event:'worker_ready',duration_ms:60000,details:{kind:'resume'}},
 {event:'worker_sample',estimated_cost_usd:0.5,observed_seconds:3600,unpriced_seconds:60}];
 const summary=summarizeStandbyEvents(rows,7);
 assert.equal(summary.replacements,2);assert.equal(summary.replacements_per_day,2/7);
 assert.equal(summary.average_cold_start_seconds,180);assert.equal(summary.average_resume_seconds,60);
 assert.equal(summary.average_cost_per_observed_standby_hour_usd,0.5);
 assert.equal(summary.unpriced_standby_seconds,60);
 assert.equal(summarizeStandbyEvents([],7).average_cold_start_seconds,null);
});
test('current-state provider disk prices replace the running GPU quote while sleeping',()=>{
 const worker={actual_status:'exited',dph_total:0.28148,disk_space:80,
  instance:{gpuCostPerHour:0,diskHour:0.0148148,totalHour:0.0148148},
  search:{gpuCostPerHour:0.2666667,totalHour:0.28148}};
 const sample=standbyCostSample(worker,true,0,'0.10');
 assert.equal(sample.hourly,0.0148148);
 assert.equal(estimateStandbyInterval(sample,{...sample,at:600000}).estimated_cost_usd,0.0148148/6);
 assert.equal(standbyCostSample({...worker,instance:undefined},true,0,undefined,
  {gpu_hourly_usd:0,storage_hourly_usd:0.02,total_hourly_usd:0.02}).hourly,0.02);
 assert.equal(standbyCostSample({...worker,instance:{totalHour:null}},true,0).hourly,null);
});
test('daily provider billing snapshots supersede old totals and retain partial-coverage warnings',()=>{
 const snapshot=(id,day,at,total,complete=true)=>({event:'billing_snapshot',instance_id:id,occurred_at:at,
  details:{day,total_usd:total,gpu_usd:total*0.7,storage_usd:total*0.2,network_usd:total*0.1,complete}});
 const rows=[snapshot(1,'2026-10-23','2026-10-24T01:00:00Z',1),
  snapshot(1,'2026-10-23','2026-10-24T02:00:00Z',1.5),
  snapshot(1,'2026-10-24','2026-10-24T03:00:00Z',0.5,false),
  snapshot(2,'2026-10-24','2026-10-24T03:00:00Z',2),
  {event:'worker_sample',estimated_cost_usd:0.25,observed_seconds:3600},
  snapshot(3,'2026-10-24','2026-10-24T03:00:00Z',-1)];
 const summary=summarizeStandbyEvents(rows.reverse(),7);
 assert.equal(summary.provider_billed_total_usd,4);
 assert.ok(Math.abs(summary.provider_billed_gpu_usd-2.8)<1e-10);
 assert.equal(summary.provider_billing_worker_days,3);
 assert.equal(summary.provider_billing_incomplete_worker_days,1);
 assert.equal(summary.provider_billing_reported_at,'2026-10-24T03:00:00.000Z');
 assert.equal(summary.estimated_standby_cost_usd,0.25,'Rendering and bandwidth bills are separate from sampled standby estimates');
 assert.equal(summarizeStandbyEvents([],1).provider_billed_total_usd,null,'No billing is unknown, not free');
});
test('market availability, cached files and last runtime verification remain separate',()=>{
 const rows=[{event:'worker_ready',instance_id:1,occurred_at:'2026-10-24T00:00:00Z'},
  {event:'passive_availability',instance_id:1,occurred_at:'2026-10-24T00:10:00Z',details:{availability:'available',reason:'exact_gpu_offer'}},
  {event:'passive_availability',instance_id:1,occurred_at:'2026-10-24T00:20:00Z',details:{availability:'unknown',reason:'provider_error'}},
  {event:'model_inventory',instance_id:1,occurred_at:'2026-10-24T00:15:00Z',details:{state:'present',present_files:7,expected_files:7,bytes:56e9}},
  {event:'worker_price',instance_id:1,occurred_at:'2026-10-24T00:20:00Z',details:{status:'exited',gpu_hourly_usd:0,storage_hourly_usd:0.015,total_hourly_usd:0.015}},
  {event:'worker_sample',instance_id:2,occurred_at:'2026-10-24T00:00:00Z'},
  {event:'worker_removed',instance_id:2,occurred_at:'2026-10-24T00:01:00Z'},
  {event:'check_skipped'}, {event:'resume_retry'}, {event:'replacement_requested'}];
 const summary=summarizeStandbyEvents(rows,1);
 assert.equal(summary.workers.length,1);
 const worker=summary.workers[0];
 assert.equal(worker.availability,'unknown','Cached files or prior health cannot imply GPU availability');
 assert.equal(worker.inventory_state,'present');
 assert.equal(worker.present_files,7);
 assert.equal(worker.last_runtime_ready_at,'2026-10-24T00:00:00Z');
 assert.equal(worker.gpu_hourly_usd,0);
 assert.equal(summary.checks_skipped,1);
 assert.equal(summary.resume_retries,1);
 assert.equal(summary.replacement_requests,1);
});
test('an incomplete provider listing retains the worker and its cache while only confirmed removal hides it',()=>{
 const rows=[{event:'passive_availability',instance_id:1,occurred_at:'2026-10-24T00:00:00Z',details:{availability:'available'}},
  {event:'model_inventory',instance_id:1,occurred_at:'2026-10-24T00:00:00Z',details:{state:'present',present_files:7}},
  {event:'worker_ready',instance_id:1,occurred_at:'2026-10-24T00:00:00Z'},
  {event:'worker_check',instance_id:1,occurred_at:'2026-10-24T00:10:00Z',details:{last_runtime_verified_at:'2026-10-24T00:09:00Z'}},
  {event:'worker_missing',instance_id:1,occurred_at:'2026-10-24T00:20:00Z',details:{reason:'listing_missing_unconfirmed'}}];
 const summary=summarizeStandbyEvents(rows,1);
 assert.equal(summary.workers.length,1);
 assert.equal(summary.workers[0].availability,'unknown');
 assert.equal(summary.workers[0].status,'listing_missing_unconfirmed');
 assert.equal(summary.workers[0].inventory_state,'present');
 assert.equal(summary.workers[0].last_runtime_ready_at,'2026-10-24T00:09:00Z');
 assert.equal(summarizeStandbyEvents([...rows,{event:'worker_missing',instance_id:1,
  occurred_at:'2026-10-24T00:30:00Z',details:{reason:'confirmed_gone'}}],1).workers.length,0);
});
