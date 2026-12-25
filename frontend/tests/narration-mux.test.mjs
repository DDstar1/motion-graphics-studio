import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import ffmpeg from 'ffmpeg-static';
import {editVideoFile} from '../src/lib/server/edit-video.ts';
const exec=promisify(execFile);
test('automatic narration mux trims the tail, retains the original, replaces native audio and uses the right source section',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'narration-mux-'));
 try{
  const originalPath=join(dir,'original.mp4'),voicePath=join(dir,'voice.wav');
  await exec(ffmpeg,['-v','error','-f','lavfi','-i','color=blue:s=64x64:r=24','-f','lavfi','-i','sine=frequency=220:sample_rate=48000','-t','2','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac',originalPath]);
  await exec(ffmpeg,['-v','error','-f','lavfi','-i','sine=frequency=880:sample_rate=48000','-t','3',voicePath]);
  const original=await readFile(originalPath);
  const placement={id:'10000000-0000-4000-8000-000000000001',soundId:'20000000-0000-4000-8000-000000000002',start:0,sourceOffset:1,duration:1,volume:.95,fadeIn:0,fadeOut:0};
  const result=await editVideoFile(original,[],[{placement,bytes:await readFile(voicePath),duration:3}],true,{trimTo:1,copyVideo:true});
  assert.equal(result.duration,1);assert.deepEqual(result.removed,[{start:1,end:2}]);
  assert.deepEqual(original,await readFile(originalPath));
  const output=join(dir,'output.mp4');await writeFile(output,result.bytes);
  const pcm=await exec(ffmpeg,['-v','error','-i',output,'-map','0:a:0','-ac','1','-ar','48000','-f','f32le','pipe:1'],{encoding:'buffer',maxBuffer:1024*1024});
  const samples=pcm.stdout;const tone=hz=>{let re=0,im=0;for(let i=4800;i<38400;i++){const v=samples.readFloatLE(i*4),phase=2*Math.PI*hz*i/48000;re+=v*Math.cos(phase);im+=v*Math.sin(phase);}return Math.hypot(re,im);};
  assert.ok(tone(880)>tone(220)*50,'Native narration must be muted');
  const info=await exec(ffmpeg,['-hide_banner','-i',output,'-t','0','-f','null','-']);
  const seconds=Number(info.stderr.match(/Duration:\s*00:00:(\d+\.\d+)/)[1]);assert.ok(seconds>=1&&seconds<1.2,'The result should be the requested narration section, within mux frame padding');
 }finally{await rm(dir,{recursive:true,force:true});}
});
