import test from 'node:test';import assert from 'node:assert/strict';
import{motionPipelineState,withoutPipelineMarkers}from'../src/lib/motion-pipeline-state.ts';
const now=Date.parse('2026-12-27T05:00:00Z');
const cache={pipeline_step:'render',pipeline_started_at:'2026-12-27T04:38:44.087Z',animate_scenes_enabled:true,files:[{path:'source'}]};
const version={status:'completed',created_at:'2026-12-27T04:49:00Z',worker_job_id:'job'};
test('completed recovery clears the old submitting stage without losing cached assets or preferences',()=>{
 assert.deepEqual(motionPipelineState(cache,[{...version,status:'failed',created_at:'2026-12-27T04:40:32Z',worker_job_id:null},version],now),{step:null,clear:true});
 assert.deepEqual(withoutPipelineMarkers(cache),{animate_scenes_enabled:true,files:cache.files});assert.equal(cache.pipeline_step,'render');
});
test('delivered queued/rendering jobs use worker progress instead of a submitting spinner',()=>{
 for(const status of ['queued','rendering'])assert.deepEqual(motionPipelineState(cache,[{...version,status}],now),{step:null,clear:true});
});
test('fresh preparation is not cleared by an older completed or failed version',()=>{
 const fresh={...cache,pipeline_started_at:new Date(now-1000).toISOString()};
 for(const status of ['completed','failed'])assert.deepEqual(motionPipelineState(fresh,[{...version,status}],now),{step:'render',clear:false});
});
test('a newer submission without a job ID stays active even with an older terminal version',()=>{
 assert.deepEqual(motionPipelineState(cache,[{...version,status:'queued',worker_job_id:null},{...version,created_at:'2026-12-27T04:00:00Z'}],now),{step:'render',clear:false});
});
test('abandoned preparation with no active versions expires after ten minutes',()=>{
 assert.equal(motionPipelineState(cache,[],now).clear,true);assert.equal(motionPipelineState({...cache,pipeline_started_at:new Date(now-1000).toISOString()},[],now).clear,false);
 assert.equal(motionPipelineState({...cache,pipeline_started_at:'invalid'},[],now).clear,true);assert.deepEqual(motionPipelineState(null,[version],now),{step:null,clear:false});
});
