import test from 'node:test';import assert from 'node:assert/strict';
import {loadAudioModule,owner} from './helpers/load-audio-module.mjs';
function fixture(t,fetcher){const old=globalThis.fetch,before=process.env.FAL_API_KEY,billing=process.env.FAL_BILLING_KEY;process.env.FAL_API_KEY='test';delete process.env.FAL_BILLING_KEY;
 t.after(()=>{globalThis.fetch=old;if(before===undefined)delete process.env.FAL_API_KEY;else process.env.FAL_API_KEY=before;if(billing!==undefined)process.env.FAL_BILLING_KEY=billing;else delete process.env.FAL_BILLING_KEY;});
 const objects=new Map();let seq=0;
 const api=loadAudioModule('fal-audio.ts',{'./video-storage.ts':{readMediaJsonVersion:async p=>objects.get(p)??null,writeMediaJsonVersion:async(p,value,etag)=>{const old=objects.get(p);if((old?.etag??null)!==etag)return false;objects.set(p,{value:structuredClone(value),etag:String(++seq)});return true;}}});
 globalThis.fetch=fetcher;return{api,objects};}
const endpoint='fal-ai/kokoro/american-english',operation={ownerId:owner,operationKey:'speech-1'};
const queued=()=>Response.json({request_id:'job-123',status_url:'https://queue.fal.run/status/job-123',response_url:'https://queue.fal.run/result/job-123'});
test('v4 Turbo is allowlisted under the exact fal endpoint without the fal-ai prefix',async t=>{
 const {api}=fixture(t,async(url,opt)=>{assert.equal(String(url),'https://queue.fal.run/elevenlabs/tts/eleven-v4-turbo');assert.equal(opt.method,'POST');return queued();});
 assert.equal((await api.falQueueSubmit('elevenlabs/tts/eleven-v4-turbo',{voice:'Sarah',text:'Hello'})).requestId,'job-123');
 await assert.rejects(api.falQueueSubmit('fal-ai/elevenlabs/tts/eleven-v4-turbo',{text:'Hello'}),/Unsupported/);
});
test('persisted fal jobs resume after polling failure without repurchasing audio; results are cached',async t=>{
 let submissions=0,fail=true;
 const {api,objects}=fixture(t,async(url,options)=>{
  if(options?.method==='POST'){submissions++;return queued();}
  if(String(url).includes('/status/'))return Response.json({status:'COMPLETED'});
  if(fail)return new Response('',{status:503});return Response.json({audio:{url:'https://v3.fal.media/file.wav'}});
 });
 await assert.rejects(api.falGenerateAudio(endpoint,{prompt:'Hello'},1000,operation),/saved audio result/);assert.equal(submissions,1);
 assert.equal([...objects.values()][0].value.state,'queued');fail=false;
 const r=await api.falGenerateAudio(endpoint,{prompt:'Hello'},1000,operation);assert.ok(r.audio.url);await api.falGenerateAudio(endpoint,{prompt:'Hello'},1000,operation);assert.equal(submissions,1);
});
test('an uncertain submission is retained and cannot be submitted again',async t=>{
 let calls=0;const{api}=fixture(t,async()=>{calls++;throw Error('Network failure');});
 await assert.rejects(api.falGenerateAudio(endpoint,{prompt:'Hello'},1000,operation));
 await assert.rejects(api.falGenerateAudio(endpoint,{prompt:'Hello'},1000,operation),/unconfirmed/);assert.equal(calls,1);
});
test('concurrent callers cannot buy the same operation twice',async t=>{
 let release,entered,posts=0;const gate=new Promise(r=>release=r),started=new Promise(r=>entered=r);
 const {api}=fixture(t,async(url,opt)=>{if(opt?.method==='POST'){posts++;entered();await gate;return queued();}return String(url).includes('/status/')?Response.json({status:'COMPLETED'}):Response.json({audio:{url:'https://fal.media/file.wav'}});});
 const first=api.falGenerateAudio(endpoint,{prompt:'Hello'},1000,operation);await started;
 await assert.rejects(api.falGenerateAudio(endpoint,{prompt:'Hello'},1000,operation),/unconfirmed/);release();await first;assert.equal(posts,1);
});
test('403 is a confirmed rejection, redacts provider bodies and allows an intentional later retry',async t=>{
 let calls=0;const{api}=fixture(t,async()=>{calls++;return new Response('PRIVATE TEXT secret signed URL',{status:403});});
 for(let i=0;i<2;i++)await assert.rejects(api.falGenerateAudio(endpoint,{prompt:'Hello'},1000,operation),e=>e.confirmedRejection&&!e.message.includes('PRIVATE'));
 assert.equal(calls,2);
});
test('rotating signed input URLs reuse the transcription operation',async t=>{
 let posts=0;const{api}=fixture(t,async(url,opt)=>{if(opt?.method==='POST'){posts++;return queued();}return String(url).includes('/status/')?Response.json({status:'COMPLETED'}):Response.json({text:'Hello',chunks:[]});});
 await api.falGenerateAudio('fal-ai/whisper',{audio_url:'https://r2/input?token=one'},1000,operation);
 await api.falGenerateAudio('fal-ai/whisper',{audio_url:'https://r2/input?token=two'},1000,operation);assert.equal(posts,1);
});
test('missing legacy jobs are not automatically repurchased and foreign queue URLs are rejected',async t=>{
 const{api}=fixture(t,async()=>Response.json({request_id:'abc',status_url:'https://foreign.example/private'}));
 await assert.rejects(api.falGenerateAudio(endpoint,{prompt:'Hello'},1000,{...operation,resumeOnly:true}),/manual recovery/);
 await assert.rejects(api.falGenerateAudio(endpoint,{prompt:'Hello'},1000,operation),/invalid job location/);
});
test('billing permission failure means unknown balance rather than zero; valid low balance is enforced',async t=>{
 let calls=0;const{api}=fixture(t,async url=>{calls++;assert.equal(String(url),'https://api.fal.ai/v1/account/billing?expand=credits');return new Response('',{status:403});});
 assert.equal(await api.falBalance(),null);assert.equal(api.falBalanceSufficient(null),true);assert.equal(await api.falBalance(),null);assert.equal(calls,1);
 process.env.FAL_BILLING_KEY='billing-key';globalThis.fetch=async(url,options)=>{assert.equal(options.headers.Authorization,'Key billing-key');return Response.json({credits:{current_balance:1.5}});};
 assert.equal(await api.falBalance(),1.5);assert.equal(api.falBalanceSufficient(1.5),false);assert.equal(api.falBalanceSufficient(2),true);
});
test('audio downloads reject private destinations and bound streamed data',async t=>{
 const{api}=fixture(t,async()=>new Response(new Uint8Array(10)));
 await assert.rejects(api.falDownloadAudio('https://127.0.0.1/audio'),/invalid media location/);
 await assert.rejects(api.falDownloadAudio('https://fal.media/audio',5),/size limit/);
 assert.equal((await api.falDownloadAudio('https://fal.media/audio',20)).length,10);
});
