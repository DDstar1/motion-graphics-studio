import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp,readFile,writeFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import {join} from 'node:path';
import ffmpeg from 'ffmpeg-static';
import {editVideoFile} from '../src/lib/server/edit-video.ts';
import {mergeVideoFiles} from '../src/lib/server/merge-video.ts';
const exec=promisify(execFile);
test('FFmpeg removes multiple sections with synchronized audio and preserves original bytes',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'clipweave-edit-test-'));
 try {
  const input=join(dir,'input.mp4');
  await exec(ffmpeg,['-v','error','-f','lavfi','-i','testsrc2=size=160x90:rate=30:duration=4','-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=4','-c:v','libx264','-c:a','aac','-shortest',input]);
  const original=await readFile(input),snapshot=Buffer.from(original);
  const result=await editVideoFile(original,[{start:0,end:0.5},{start:1.5,end:2},{start:3.5,end:4}]);
  assert.equal(result.originalDuration,4); assert.equal(result.duration,2.5);assert.deepEqual(original,snapshot);
  const output=join(dir,'output.mp4');await writeFile(output,result.bytes);
  const {stderr}=await exec(ffmpeg,['-hide_banner','-i',output,'-map','0:v:0','-map','0:a:0','-f','null','-']);
  assert.match(stderr,/Duration: 00:00:02\.5/);assert.match(stderr,/Audio: aac/);
  assert.ok(result.bytes.length>1000);
  const merged=await mergeVideoFiles([result.bytes,original]);
  const mergedPath=join(dir,'merged.mp4');await writeFile(mergedPath,merged);
  const info=await exec(ffmpeg,['-hide_banner','-i',mergedPath,'-map','0:v:0','-map','0:a:0','-f','null','-']);
  assert.match(info.stderr,/Duration: 00:00:06\.[56]/);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('FFmpeg supports videos without audio',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'clipweave-silent-test-'));
 try {
  const input=join(dir,'input.mp4');await exec(ffmpeg,['-v','error','-f','lavfi','-i','color=c=blue:size=160x90:rate=30:duration=2','-c:v','libx264',input]);
  const result=await editVideoFile(await readFile(input),[{start:0.5,end:1}]);
  assert.equal(result.duration,1.5);assert.ok(result.bytes.length>1000);
 }finally{await rm(dir,{recursive:true,force:true});}
});

const soundId='2a17c28c-45bd-49c4-a371-50912581c771';
const soundPlacement=(overrides={})=>({id:'9e56cd26-005a-43e9-b9ef-5b6f93b71857',soundId,start:1,sourceOffset:0,duration:2,volume:0.4,fadeIn:0.5,fadeOut:0.5,...overrides});
function wave(seconds,signal){
 const rate=48000,frames=Math.round(seconds*rate),bytes=Buffer.alloc(44+frames*2);
 bytes.write('RIFF',0);bytes.writeUInt32LE(bytes.length-8,4);bytes.write('WAVEfmt ',8);
 bytes.writeUInt32LE(16,16);bytes.writeUInt16LE(1,20);bytes.writeUInt16LE(1,22);
 bytes.writeUInt32LE(rate,24);bytes.writeUInt32LE(rate*2,28);bytes.writeUInt16LE(2,32);bytes.writeUInt16LE(16,34);
 bytes.write('data',36);bytes.writeUInt32LE(frames*2,40);
 for(let i=0;i<frames;i++)bytes.writeInt16LE(Math.round(Math.max(-1,Math.min(1,signal(i/rate)))*32767),44+i*2);
 return bytes;
}
async function pcm(path){
 const {stdout}=await exec(ffmpeg,['-v','error','-i',path,'-map','0:a:0','-ac','1','-ar','48000','-f','f32le','pipe:1'],{encoding:'buffer',maxBuffer:8*1024*1024});
 const values=new Float32Array(stdout.length/4);
 for(let i=0;i<values.length;i++)values[i]=stdout.readFloatLE(i*4);
 return values;
}
function amplitude(samples,frequency,start,end){
 const first=Math.round(start*48000),last=Math.round(end*48000);
 let sine=0,cosine=0;
 for(let i=first;i<last;i++){
  const phase=2*Math.PI*frequency*i/48000;
  sine+=samples[i]*Math.sin(phase);cosine+=samples[i]*Math.cos(phase);
 }
 return 2*Math.hypot(sine,cosine)/(last-first);
}

test('FFmpeg mixes independently timed sounds with fades while preserving original audio gain',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'clipweave-mix-test-'));
 try{
  const voice=join(dir,'voice.wav'),input=join(dir,'input.mp4');
  await writeFile(voice,wave(4,t=>0.12*Math.sin(2*Math.PI*440*t)));
  await exec(ffmpeg,['-v','error','-f','lavfi','-i','color=c=blue:size=160x90:rate=30:duration=4','-i',voice,'-c:v','libx264','-c:a','aac','-shortest',input]);
  const original=await readFile(input),snapshot=Buffer.from(original);
  const sound=wave(3,t=>0.2*Math.sin(2*Math.PI*880*t));
  const placements=[soundPlacement(),soundPlacement({id:'90f918f8-5096-4f26-b632-5669604f1324',start:3.5,duration:0.25,volume:0.2,fadeIn:0,fadeOut:0})];
  const mixed=await editVideoFile(original,[],placements.map(placement=>({placement,bytes:sound,duration:3})));
  assert.equal(mixed.duration,4);assert.deepEqual(mixed.backgroundSounds,placements);assert.deepEqual(original,snapshot);
  const output=join(dir,'mixed.mp4');await writeFile(output,mixed.bytes);
  const base=await pcm(input),samples=await pcm(output);
  for(const [start,end]of[[0.2,0.8],[1.6,2.2],[3.55,3.7]]){
   const ratio=amplitude(samples,440,start,end)/amplitude(base,440,start,end);
   assert.ok(Math.abs(ratio-1)<0.04,`Original gain changed: ${ratio}`);
  }
  assert.ok(amplitude(samples,880,0.2,0.8)<0.002,'Sound began before its placement');
  assert.ok(Math.abs(amplitude(samples,880,1.7,2.2)-0.08)<0.008,'Per-sound volume was not applied');
  const fadeIn=amplitude(samples,880,1.05,1.15),fadeOut=amplitude(samples,880,2.85,2.95);
  assert.ok(fadeIn>0.008&&fadeIn<0.025,`Fade in missing: ${fadeIn}`);
  assert.ok(fadeOut>0.008&&fadeOut<0.025,`Fade out missing: ${fadeOut}`);
  assert.ok(amplitude(samples,880,3.1,3.3)<0.002,'First placement did not stop');
  assert.ok(Math.abs(amplitude(samples,880,3.55,3.7)-0.04)<0.008,'Second placement timing or volume is wrong');
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('background sounds use the final cut timeline and the selected source offset',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'clipweave-cut-sound-test-'));
 try{
  const input=join(dir,'silent.mp4');
  await exec(ffmpeg,['-v','error','-f','lavfi','-i','color=c=blue:size=160x90:rate=30:duration=3','-c:v','libx264',input]);
  const sound=wave(2,t=>0.2*Math.sin(2*Math.PI*(t<1?660:880)*t));
  const placement=soundPlacement({start:0.5,sourceOffset:1,duration:0.8,volume:0.5,fadeIn:0,fadeOut:0});
  const result=await editVideoFile(await readFile(input),[{start:0,end:1}],[{placement,bytes:sound,duration:2}]);
  assert.equal(result.duration,2);
  const output=join(dir,'edited.mp4');await writeFile(output,result.bytes);
  const samples=await pcm(output);
  assert.ok(amplitude(samples,880,0.1,0.3)<0.001,'Sound did not respect its start time');
  assert.ok(Math.abs(amplitude(samples,880,0.7,1.1)-0.1)<0.01,'Sound offset or final timeline is wrong');
  assert.ok(amplitude(samples,660,0.7,1.1)<0.002,'Unselected beginning of source was played');
  assert.ok(amplitude(samples,880,1.6,1.9)<0.001,'Sound continued after its duration');
  assert.ok(samples.length>=1.99*48000,'Silent video tail was truncated when sound ended');
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('narration replacement mutes the complete native soundtrack while preserving the selected narration',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'clipweave-narration-mix-'));
 try{
  const voice=join(dir,'native.wav'),input=join(dir,'input.mp4');
  await writeFile(voice,wave(4,t=>0.12*Math.sin(2*Math.PI*440*t)));
  await exec(ffmpeg,['-v','error','-f','lavfi','-i','color=c=blue:size=160x90:rate=30:duration=4','-i',voice,'-c:v','libx264','-c:a','aac','-shortest',input]);
  const replacement=wave(3,t=>0.2*Math.sin(2*Math.PI*880*t));
  const edited=await editVideoFile(await readFile(input),[],[{placement:soundPlacement({start:0,sourceOffset:0,duration:3,volume:1,fadeIn:0,fadeOut:0}),bytes:replacement,duration:3}],true);
  const path=join(dir,'narration.mp4');await writeFile(path,edited.bytes);const samples=await pcm(path);
  assert.ok(amplitude(samples,440,0.5,2.5)<0.002,'Native speech leaked into the replacement mix');
  assert.ok(amplitude(samples,880,0.5,2.5)>0.18,'Replacement narration was muted');
  assert.ok(amplitude(samples,440,3.2,3.8)<0.002,'Native audio resumed outside the narration placement');
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('captions change exported pixels and switching them off preserves the uncaptained picture',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'clipweave-captions-test-'));
 try{
  const input=join(dir,'input.mp4');await exec(ffmpeg,['-v','error','-f','lavfi','-i','color=c=black:size=320x180:rate=10:duration=2','-c:v','libx264',input]);
  const bytes=await readFile(input),settings={enabled:true,position:'bottom',portrait:false,cues:[{id:'one',text:'Hello world',start:.2,end:1.8}]};
  const on=await editVideoFile(bytes,[],[],false,{subtitles:settings});
  const off=await editVideoFile(bytes,[],[],false,{subtitles:{...settings,enabled:false}});
  await writeFile(join(dir,'on.mp4'),on.bytes);await writeFile(join(dir,'off.mp4'),off.bytes);
  const frame=async file=>(await exec(ffmpeg,['-v','error','-ss','1','-i',join(dir,file),'-frames:v','1','-f','rawvideo','-pix_fmt','gray','-'],{encoding:'buffer',maxBuffer:1024*1024})).stdout;
  assert.notDeepEqual(await frame('on.mp4'),await frame('off.mp4'));assert.equal(on.duration,2);assert.equal(off.duration,2);
 }finally{await rm(dir,{recursive:true,force:true});}
});
