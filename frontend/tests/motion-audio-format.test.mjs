import test from 'node:test';import assert from 'node:assert/strict';
import {spawnSync,execFileSync} from 'node:child_process';import ffmpeg from 'ffmpeg-static';
import {loadAudioModule} from './helpers/load-audio-module.mjs';
const {normalizeMotionAudio}=loadAudioModule('normalize-background-audio.ts',{});
for(const format of ['wav','flac'])test(`${format} provider bytes are converted into a real stereo MP3 with measured duration`,async()=>{
 const source=execFileSync(ffmpeg,['-v','error','-f','lavfi','-i','anullsrc=r=24000:cl=mono','-t','0.4','-f',format,'pipe:1']);
 const r=await normalizeMotionAudio(source);
 const decoded=spawnSync(ffmpeg,['-hide_banner','-i','pipe:0','-t','0','-f','null','-'],{input:r.bytes});
 assert.equal(decoded.status,0);assert.match(decoded.stderr.toString(),/Audio: mp3/);assert.match(decoded.stderr.toString(),/stereo/);
 assert.ok(r.duration>=.4&&r.duration<.6);assert.notEqual(r.bytes.subarray(0,4).toString(),'RIFF');assert.notEqual(r.bytes.subarray(0,4).toString(),'fLaC');
});
test('a short owned generated music track is extended to cover its requested timeline',async()=>{
 const source=execFileSync(ffmpeg,['-v','error','-f','lavfi','-i','anullsrc=r=24000:cl=mono','-t','0.4','-f','wav','pipe:1']);
 const r=await normalizeMotionAudio(source,1.2);assert.ok(r.duration>=1.2&&r.duration<1.35);
 await assert.rejects(normalizeMotionAudio(source,601),/Invalid background music duration/);
});
