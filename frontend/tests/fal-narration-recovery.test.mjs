import test from 'node:test';import assert from 'node:assert/strict';
import {NARRATION_PRESET_NAMES} from '../src/lib/narration-presets.ts';
import {loadAudioModule,owner} from './helpers/load-audio-module.mjs';
const project='20000000-0000-4000-8000-000000000002';
class FalAudioError extends Error{constructor(message,status=503){super(message);this.status=status;}get confirmedRejection(){return this.status===403;}}
function fixture(selectedVoice="Roger"){let row=null,tts=0,whisper=0,failTiming=true;const objects=new Map();
 const db={from(){let patch,remove=false;const q={select(){return q;},eq(){return q;},update(value){patch=value;return q;},delete(){remove=true;return q;},maybeSingle:async()=>({data:row}),single:async()=>{if(patch)Object.assign(row,patch);return{data:row};},then(resolve,reject){if(remove)row=null;else if(patch)Object.assign(row,patch);return Promise.resolve({data:row}).then(resolve,reject);}};return q;},async rpc(_,args){row={id:args.p_id,status:'pending'};return{data:true};}};
 const api=loadAudioModule('narration-audio.ts',{
 './admin.ts':{adminClient:()=>db},'./narration-catalog.ts':{requirePublicNarrationVoice:async id=>{if(id!=='elevenlabs-v4-turbo:'+selectedVoice)throw Error('Choose a new narrator');return{id,name:selectedVoice};}},
 './background-sounds.ts':{BACKGROUND_SOUNDS_TABLE:'sounds',soundForClient:async row=>({id:row.id})},
 './sound-eviction.ts':{makeRoomForGeneratedSounds:async()=>{}},'./normalize-background-audio.ts':{normalizeBackgroundAudio:async()=>({bytes:Buffer.from('normalized'),duration:2})},
 './video-storage.ts':{downloadMediaBounded:async path=>{if(!objects.has(path))throw Error('missing');return objects.get(path);},uploadMedia:async(path,bytes)=>objects.set(path,bytes),deleteMedia:async paths=>paths.forEach(p=>objects.delete(p)),signedMediaUrl:async()=> 'https://r2.example/owned.m4a'},
 './eleven-receipts.ts':{stageReceipt:async()=>{},insertReceipt:async()=>{}},
 './fal-audio.ts':{FalAudioError,falDownloadAudio:async()=>Buffer.from('generated MP3'),falGenerateAudio:async(endpoint,input)=>{
  if(endpoint==='elevenlabs/tts/eleven-v4-turbo'){assert.equal(input.voice,selectedVoice);assert.equal(input.text,'Hello world.');assert.equal(input.timestamps,false);assert.equal(input.speed,undefined);assert.equal(input.prompt,undefined);assert.equal(input.stability,0.65);assert.equal(input.similarity_boost,0.75);assert.equal(input.language_code,'en');assert.equal(input.output_format,'mp3_44100_128');tts++;return{audio:{url:'https://fal.media/voice.mp3'}};}
  whisper++;if(failTiming)throw new FalAudioError('Saved timing job not ready',409);
  return{text:'Hello world.',chunks:[{text:'Hello',timestamp:[0,.8]},{text:'world.',timestamp:[.9,1.9]}]};
 }},
 });return{api,objects,get row(){return row;},get counts(){return{tts,whisper};},completeTiming(){failTiming=false;}};
}
test('timing failure preserves generated speech and a later retry never buys a second voiceover',async()=>{
 const f=fixture();await assert.rejects(f.api.createNarrationAudio(owner,project,'Hello world.','elevenlabs-v4-turbo:Roger',''),/timing job/);
 assert.equal(f.row.status,'processing');assert.ok([...f.objects.keys()].some(p=>p.endsWith('/source.mp3')));f.completeTiming();
 const r=await f.api.createNarrationAudio(owner,project,'Hello world.','elevenlabs-v4-turbo:Roger','');assert.equal(f.row.status,'ready');assert.equal(r.manifest.words.length,2);assert.equal(f.counts.tts,1);
 await f.api.createNarrationAudio(owner,project,'Hello world.','elevenlabs-v4-turbo:Roger','');assert.deepEqual(f.counts,{tts:1,whisper:2});
});
test('an old voice ID cannot be sent to Kokoro or reserve a sound',async()=>{
 const f=fixture();await assert.rejects(f.api.createNarrationAudio(owner,project,'Hello world.','legacy-eleven',''),/Choose a new narrator/);assert.equal(f.row,null);assert.equal(f.counts.tts,0);
});

test('all 22 picker presets map to their exact Turbo voice names and independent audio cache entries',async()=>{
 const ids=new Set();
 for(const name of NARRATION_PRESET_NAMES){
  const f=fixture(name);f.completeTiming();const r=await f.api.createNarrationAudio(owner,project,'Hello world.','elevenlabs-v4-turbo:'+name,'');
  assert.equal(r.manifest.voice,'elevenlabs-v4-turbo:'+name);assert.equal(f.counts.tts,1);ids.add(r.sound.id);
 }
 assert.equal(ids.size,22);
});
