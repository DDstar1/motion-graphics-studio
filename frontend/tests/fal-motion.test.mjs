import test from 'node:test';
import assert from 'node:assert/strict';
import {z} from 'zod';
process.env.FAL_API_KEY ||= 'test-only';
import {loadAudioModule,owner} from './helpers/load-audio-module.mjs';
function fixture(){
 const objects=new Map(),requests=[],usage=[];let submits=0,polls=0,failPoll=false,reject=false;let output={output:'{"text":"Approved words"}',usage:{prompt_tokens:10,completion_tokens:4,cost:0.000012},reasoning:'private'};
 class FalAudioError extends Error{constructor(m,status=503){super(m);this.status=status;}get confirmedRejection(){return this.status>=400&&this.status<500&&this.status!==409;}}
 const storage={readMediaJsonVersion:async p=>objects.has(p)?structuredClone(objects.get(p)):null,writeMediaJsonVersion:async(p,value,etag)=>{const prev=objects.get(p);if((prev?.etag??null)!==etag)return false;objects.set(p,{value:structuredClone(value),etag:String(Number(prev?.etag??0)+1)});return true;}};
 const api=loadAudioModule('fal-motion.ts',{'./fal-audio.ts':{FalAudioError,falQueueSubmit:async(e,r)=>{submits++;requests.push(r);if(reject)throw new FalAudioError('rejected',402);return{requestId:'paid-1',statusUrl:'https://queue.fal.run/status',responseUrl:'https://queue.fal.run/result'};},falQueuePoll:async()=>{polls++;if(failPoll)throw new FalAudioError('Audio is processing',409);return output;},falDownloadAudio:async()=>Buffer.from('image')},'./video-storage.ts':storage,'./elevenlabs-id.ts':{elevenAssetId:()=>owner},'./generation-usage.ts':{recordUsage:async r=>usage.push(r)}});
 const operation={ownerId:owner,projectId:'project',action:'plan'};
 return{api,objects,requests,usage,operation,get submits(){return submits;},get polls(){return polls;},set failPoll(v){failPoll=v;},set reject(v){reject=v;},set output(v){output=v;}};
}
test('accepted paid job survives timeout and completed result is reused without reasoning',async()=>{
 const f=fixture();f.failPoll=true;
 await assert.rejects(f.api.falMotionJob(f.api.MOTION_ROUTER,{model:'test'},100,f.operation),e=>e.status===409&&!e.message.includes('Audio'));
 f.failPoll=false;await f.api.falMotionJob(f.api.MOTION_ROUTER,{model:'test'},100,f.operation);await f.api.falMotionJob(f.api.MOTION_ROUTER,{model:'test'},100,f.operation);
 assert.equal(f.submits,1);assert.equal(f.polls,2);assert.ok(!JSON.stringify([...f.objects.values()]).includes('private'));assert.equal(f.usage[0].provider,'fal');assert.ok(Math.abs(f.usage[0].estimated_cost_cents-0.0012)<1e-12);
});
test('ambiguous submission never purchases again; confirmed rejection can retry',async()=>{
 const f=fixture();f.reject=true;await assert.rejects(f.api.falMotionJob(f.api.MOTION_ROUTER,{},100,f.operation));f.reject=false;await f.api.falMotionJob(f.api.MOTION_ROUTER,{},100,f.operation);assert.equal(f.submits,2);
 const g=fixture();const hashJob=await g.api.falMotionJob(g.api.MOTION_ROUTER,{},100,g.operation);assert.ok(hashJob);const saved=[...g.objects.values()][0];saved.value={...saved.value,state:'submitting',job:undefined,result:undefined};await assert.rejects(g.api.falMotionJob(g.api.MOTION_ROUTER,{},100,g.operation),e=>e.status===409);assert.equal(g.submits,1);
});
test('structured adapter preserves correction turns and stable media identities; Sonnet reasoning enabled',async()=>{
 const f=fixture(),args={model:f.api.MOTION_SOURCE_MODEL,instructions:'Generate',schema:z.object({text:z.string()}).strict(),messages:[{role:'user',content:[{type:'input_text',text:'Brief'},{type:'input_image',image_url:'https://signed/one',media_key:'r2:ref'}]},{role:'assistant',content:'wrong timing'},{role:'user',content:'Correct timing'}],maxTokens:32000,timeout:100,operation:f.operation};
 await f.api.falStructured(args);await f.api.falStructured({...args,messages:[{...args.messages[0],content:[args.messages[0].content[0],{type:'input_image',image_url:'https://signed/two',media_key:'r2:ref'}]},...args.messages.slice(1)]});
 assert.equal(f.submits,1);assert.equal(f.requests[0].reasoning,true);assert.equal(JSON.parse(f.requests[0].prompt).length,3);
});
test('invalid structured response gets one bounded correction and incomplete response fails',async()=>{
 const f=fixture(),args={model:f.api.MOTION_PLAN_MODEL,instructions:'Extract',schema:z.object({text:z.string()}),messages:[{role:'user',content:'Brief'}],maxTokens:100,timeout:100,operation:f.operation};f.output={output:'bad'};
 await assert.rejects(f.api.falStructured(args),/invalid structured/);assert.equal(f.submits,2);assert.equal(f.requests[0].reasoning,false);assert.equal(JSON.parse(f.requests[1].prompt).length,3);
 const g=fixture();g.output={output:'{"text":"partial"}',partial:true};await assert.rejects(g.api.falStructured({...args,operation:g.operation}),/incomplete/);assert.equal(g.submits,1);
});
test('exact quoted narration works without any AI configuration; extracted spans cannot paraphrase',async()=>{
 let calls=0;const api=loadAudioModule('narration-extraction.ts',{'./fal-motion.ts':{falStructured:async()=>{calls++;return{output_parsed:{spokenParts:['Changed words'],ambiguous:false}};},MOTION_PLAN_MODEL:'haiku'},'../narration-workflow.ts':{NO_NARRATION:'none'}});
 assert.equal((await api.extractNarrationPrompt('Show logo. Narrator says: “Your exact words.”',{})).text,'Your exact words.');assert.equal(calls,0);
 await assert.rejects(api.extractNarrationPrompt('Original words.',{distinctId:owner,sessionId:'project'}),/without changing words/);
});
test('missing fal configuration does not strand a submitting claim',async()=>{
 const f=fixture(),saved=process.env.FAL_API_KEY;delete process.env.FAL_API_KEY;
 try{await assert.rejects(f.api.falMotionJob(f.api.MOTION_ROUTER,{},100,f.operation),/Configure/);assert.equal(f.objects.size,0);assert.equal(f.submits,0);}finally{process.env.FAL_API_KEY=saved;}
});
