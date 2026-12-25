import test from 'node:test';
import assert from 'node:assert/strict';
import {imagePullPercent,startupProgress,workerStartupProgress} from '../src/lib/startup-progress.ts';
import {progressView,downloadSecondsLeft} from '../src/lib/render-progress.ts';

// Shaped like vast-slim: one 2 GB layer dominates a 3 GB image.
const sizes=new Map([['aaaaaaaaaaaa',2_000_000_000],['bbbbbbbbbbbb',700_000_000],['cccccccccccc',300_000_000]]);
const at=seconds=>new Date(seconds*1000).toISOString();

test('whole-image percent weights each pulled layer by its registry size',()=>{
 assert.equal(imagePullPercent('nothing pulled yet',sizes),null);
 assert.equal(imagePullPercent('aaaaaaaaaaaa: Pulling fs layer\nbbbbbbbbbbbb: Pulling fs layer',sizes),0);
 assert.equal(imagePullPercent('cccccccccccc: Download complete',sizes),10);
 // A layer the host already had counts as done.
 assert.equal(imagePullPercent('bbbbbbbbbbbb: Already exists\ncccccccccccc: Pull complete',sizes),33.3);
 // Byte progress inside the big layer moves the bar between layer completions.
 assert.equal(imagePullPercent('cccccccccccc: Verifying Checksum\naaaaaaaaaaaa: Downloading [=====>  ] 1.0GB/2.0GB',sizes),43.3);
 // Unknown layers (another image) are ignored rather than counted.
 assert.equal(imagePullPercent('ffffffffffff: Pull complete',sizes),null);
});

test('an image pull with known layer sizes reports one overall percentage',()=>{
 const logs='aaaaaaaaaaaa: Pulling fs layer\ncccccccccccc: Download complete\nbbbbbbbbbbbb: Extracting';
 const parsed=startupProgress(logs,'loading',0,sizes);
 assert.equal(parsed.stage,'image');
 assert.equal(parsed.percent,33.3);
 assert.equal(parsed.image_layer,undefined);
 const view=progressView(parsed,at(0),0);
 assert.equal(view.label,'Preparing worker image');
 assert.equal(view.percentLabel,'Progress');
 // Without sizes the old per-layer behaviour is unchanged.
 assert.equal(startupProgress(logs,'loading',0).percent,undefined);
});

test('time left uses the rate since the stage first reported a percentage',()=>{
 const first=workerStartupProgress('bbbbbbbbbbbb: Already exists','loading',null,0,sizes);
 // A cached 23% at the start must not count as download speed.
 assert.equal(first.start_percent,23.3);
 assert.equal(first.percent_started_at,at(0));
 assert.equal(downloadSecondsLeft(first,first.percent,0),null);
 const later=workerStartupProgress('bbbbbbbbbbbb: Already exists\ncccccccccccc: Pull complete','loading',first,60_000,sizes);
 assert.equal(later.percent,33.3);
 assert.equal(later.start_percent,23.3);
 assert.equal(later.percent_started_at,at(0));
 // 10 points in 60 s -> 66.7 points left at 6 s/point = ~400 s.
 assert.equal(downloadSecondsLeft(later,later.percent,60_000),401);
 // Time since the last update counts down the estimate.
 assert.equal(downloadSecondsLeft(later,later.percent,160_000),301);
 assert.equal(progressView(later,at(0),60_000).remainingSeconds,401);
});

test('no estimate from too little evidence, a finished pull or a per-layer percent',()=>{
 const base={stage:'image',updated_at:at(10),started_at:at(0),percent_started_at:at(0),start_percent:0};
 assert.equal(downloadSecondsLeft({...base},50,10_000),null); // under 20 s
 assert.equal(downloadSecondsLeft({...base,updated_at:at(30)},1,30_000),null); // under 2 points
 assert.equal(downloadSecondsLeft({...base,updated_at:at(30)},100,30_000),null); // extracting
 const layer={...base,updated_at:at(30),image_layer:'aaaaaaaaaaaa',percent:40};
 assert.equal(progressView(layer,at(0),30_000).remainingSeconds,null);
 assert.equal(progressView(layer,at(0),30_000).percentLabel,'Progress');
});

test('started_at keeps its stage-level meaning when the estimate restarts',()=>{
 const download=workerStartupProgress('[ClipWeave startup] {"stage":"runtime","runtime_phase":"downloading","percent":10}','running',null,0);
 const extract=workerStartupProgress('[ClipWeave startup] {"stage":"runtime","runtime_phase":"extracting","percent":100}','running',download,90_000);
 assert.equal(extract.started_at,download.started_at);
 assert.equal(extract.percent_started_at,undefined);
 const again=workerStartupProgress('[ClipWeave startup] {"stage":"runtime","runtime_phase":"downloading","percent":20}','running',extract,120_000);
 assert.equal(again.started_at,download.started_at);
 assert.equal(again.start_percent,20);
});
