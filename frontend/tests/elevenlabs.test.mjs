import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { elevenAssetId } from '../src/lib/server/elevenlabs-id.ts';
import { generatedAudioDetails, elevenProviderError, ElevenLabsError } from '../src/lib/elevenlabs.ts';
import { audioRequest, designRequest, elevenRequest, elevenAudio, audioEstimate } from '../src/lib/server/elevenlabs.ts';
import { readElevenVoiceState, writeElevenVoiceState } from '../src/lib/server/elevenlabs-voices.ts';
import { isPlatformAdmin } from '../src/lib/server/billing-access.ts';
const require=createRequire(import.meta.url),owner='10000000-0000-4000-8000-000000000001',project='40000000-0000-4000-8000-000000000004';
let moduleId=0;
async function load(relativePath,dependencies){
 if(dependencies['@/lib/server/elevenlabs']?.elevenRequest) dependencies['@/lib/server/elevenlabs-budget']={budgetedElevenRequest:async(_id,_credits,...args)=>dependencies['@/lib/server/elevenlabs'].elevenRequest(...args)};
 const key=`eleven-route-${moduleId++}`;globalThis[key]=dependencies;
 let code=ts.transpileModule(await readFile(new URL(relativePath,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
 code=code.replace(/import ["']server-only["'];\s*/g,'').replace(/import\s+(\{[^;]+?\})\s+from\s+["']([^"']+)["'];/g,(statement,bindings,specifier)=>{
  if(Object.hasOwn(dependencies,specifier))return `const ${bindings.replace(/\bas\b/g,':')} = globalThis[${JSON.stringify(key)}][${JSON.stringify(specifier)}];`;
  if(specifier==='zod')return `import ${bindings} from ${JSON.stringify(pathToFileURL(require.resolve('zod')).href)};`;
  if(['@/lib/request-origin','../request-origin.ts'].includes(specifier))return `import ${bindings} from ${JSON.stringify(new URL('../src/lib/request-origin.ts',import.meta.url).href)};`;
  if(specifier.startsWith('node:'))return statement;throw Error(`Unmocked ${specifier}`);
 });
 return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}#${key}`);
}

test('paid operations require the owner and same origin before any provider call',async()=>{
 let user={id:owner,email:'another@example.com'};
 const auth=await load('../src/app/api/elevenlabs/shared.ts',{'@/lib/server/render-auth':{authenticatedClient:async()=>({user})},'@/lib/server/billing-access':{isPlatformAdmin},'@/lib/elevenlabs':{ElevenLabsError}});
 const req=origin=>new Request('https://clipweave.xyz/api/elevenlabs',{headers:{origin}});
 await assert.rejects(auth.elevenOwner(req('https://clipweave.xyz'),true),e=>e.status===403);
 user={id:owner,email:'abhuluimendestiny@gmail.com'};
 await assert.rejects(auth.elevenOwner(req('https://attacker.test'),true),e=>e.status===403);
 assert.equal((await auth.elevenOwner(req('https://clipweave.xyz'),true)).user.id,owner);
});
test('input validation rejects unconfirmed charges, arbitrary models, missing spoken text and unbounded music',()=>{
 const music={kind:'music',name:'Piano',prompt:'Gentle piano',seconds:6,confirmed:true};
 assert.equal(audioRequest.parse(music).seconds,6);
 for(const invalid of [{...music,seconds:121},{...music,seconds:NaN},{...music,confirmed:false},{...music,extra:'injection'}])assert.equal(audioRequest.safeParse(invalid).success,false);
 const narration={kind:'narration',name:'Narration',projectId:project,text:'Read these words.',voiceId:'voice_1',model:'eleven_v4',confirmed:true};
 assert.equal(audioRequest.safeParse(narration).success,true);
 for(const invalid of [{...narration,text:''},{...narration,model:'unknown'},{...narration,voiceId:'../secrets'}])assert.equal(audioRequest.safeParse(invalid).success,false);
 assert.equal(designRequest.safeParse({action:'design',name:'Test',description:'A warm gentle narrator.',text:'too short',confirmed:true}).success,false);
 assert.equal(audioEstimate(music).estimatedCredits,90);
});
test('asset IDs isolate accounts, scripts, models and projects; narration scope comes from trusted storage paths',()=>{
 assert.equal(elevenAssetId(owner,['speech','v4']),elevenAssetId(owner,['speech','v4']));
 assert.notEqual(elevenAssetId(owner,['speech','v4']),elevenAssetId(project,['speech','v4']));
 assert.notEqual(elevenAssetId(owner,['speech','v4']),elevenAssetId(owner,['speech','v3']));
 assert.equal(generatedAudioDetails(`r2:audio/background-sounds/${owner}/id/elevenlabs-narration-${project}.m4a`).projectId,project);
 assert.equal(generatedAudioDetails('r2:audio/uploaded.m4a').kind,'music');
 const state={version:1,voiceId:'mapped-voice',owned:true,candidates:[{id:'preview',path:'r2:audio/user/test.mp3'}]};
 assert.deepEqual(readElevenVoiceState(writeElevenVoiceState(state)),state);
 assert.equal(readElevenVoiceState('vast:waiting:abc'),null);
});
test('provider errors are actionable and never echo private provider details',async()=>{
 const previous=globalThis.fetch,key=process.env.ELEVENLABS_API_KEY;process.env.ELEVENLABS_API_KEY='test-secret';let calls=0;
 globalThis.fetch=async()=>{calls++;return Response.json({detail:{status:'quota_exceeded',message:'private test-secret data'}},{status:402});};
 try{await assert.rejects(elevenRequest('/v1/music',{}),e=>e.status===402&&/allowance/.test(e.message)&&!e.message.includes('test-secret'));assert.equal(calls,1);
 globalThis.fetch=async()=>{calls++;throw Error('test-secret');};await assert.rejects(elevenRequest('/v1/music',{}),e=>e.status===503&&/not be retried/.test(e.message));assert.equal(calls,2);
 }finally{globalThis.fetch=previous;if(key===undefined)delete process.env.ELEVENLABS_API_KEY;else process.env.ELEVENLABS_API_KEY=key;}
 assert.match(elevenProviderError(400,'maximum_voices').message,/slots/);
 await assert.rejects(elevenAudio(Response.json({audio:'invalid'})),/unexpected audio/);
});

async function audioFixture(){
 const rows=[],objects=new Map();let providerCalls=0,failure=null;
 const db={from(table){const filters=[];let patch=null,remove=false;const q={select(){return q;},eq(k,v){filters.push([k,v]);return q;},update(v){patch=v;return q;},delete(){remove=true;return q;},async maybeSingle(){return finish(false);},async single(){return finish(true);},then(resolve,reject){return finish(false).then(resolve,reject);}};
 async function finish(single){if(table==='comfyTR_projects')return{data:{id:project},error:null};const row=rows.find(r=>filters.every(([k,v])=>r[k]===v));if(row&&patch)Object.assign(row,patch);if(row&&remove)rows.splice(rows.indexOf(row),1);return {data:row??null,error:single&&!row?{code:'NOT_FOUND'}:null};}return q;},async rpc(_name,args){if(rows.some(r=>r.id===args.p_id))return{data:null,error:{code:'23505'}};rows.push({id:args.p_id,owner_id:args.p_owner,name:args.p_name,status:'pending'});return{data:true,error:null};}};
 const shared=await load('../src/app/api/elevenlabs/shared.ts',{'@/lib/server/render-auth':{authenticatedClient:async()=>({user:{id:owner,email:'abhuluimendestiny@gmail.com'},client:db})},'@/lib/server/billing-access':{isPlatformAdmin},'@/lib/elevenlabs':{ElevenLabsError}});
 const api=await load('../src/app/api/elevenlabs/audio/route.ts',{
 '@/lib/server/admin':{adminClient:()=>db},'@/lib/server/elevenlabs':{audioRequest,audioEstimate,elevenAudio,elevenConfigured:()=>true,elevenRequest:async()=>{providerCalls++;if(failure)throw failure;return new Response(new Uint8Array([1,2,3]),{headers:{'Content-Type':'audio/mpeg'}});}},
 '@/lib/server/elevenlabs-id':{elevenAssetId},'@/lib/elevenlabs':{ElevenLabsError},'@/lib/server/background-sounds':{BACKGROUND_SOUNDS_TABLE:'comfyTR_background_sounds',soundForClient:async r=>({id:r.id,name:r.name})},
 '@/lib/server/normalize-background-audio':{normalizeBackgroundAudio:async bytes=>({bytes,duration:6})},'@/lib/server/video-storage':{uploadMedia:async(path,bytes)=>objects.set(path,bytes),downloadMediaBounded:async path=>{if(!objects.has(path))throw Error('Not found');return objects.get(path);},deleteMedia:async paths=>paths.forEach(p=>objects.delete(p))},'../shared':shared});
 return{rows,objects,api,get calls(){return providerCalls;},fail(error){failure=error;},send(input){return api.POST(new Request('https://clipweave.xyz/api/elevenlabs/audio',{method:'POST',headers:{Origin:'https://clipweave.xyz','Content-Type':'application/json'},body:JSON.stringify(input)}));}};
}
const music={kind:'music',name:'Piano',prompt:'Gentle piano at sunset.',seconds:6,confirmed:true};
test('saved music is reused even after renaming, without another provider request',async()=>{
 const f=await audioFixture();assert.equal((await f.send(music)).status,200);assert.equal(f.calls,1);
 const second=await f.send({...music,name:'New name'});assert.equal(second.status,200);assert.equal((await second.json()).reused,true);assert.equal(f.calls,1);assert.equal(f.rows.length,1);
});
test('uncertain paid outcomes retain a durable reservation and cannot be submitted again',async()=>{
 const f=await audioFixture();f.fail(new ElevenLabsError('Provider timeout',503));assert.equal((await f.send(music)).status,503);assert.equal(f.rows.length,1);
 assert.equal((await f.send(music)).status,409);assert.equal(f.calls,1);
});
test('confirmed funding rejection releases its slot so a funded account can explicitly retry',async()=>{
 const f=await audioFixture();f.fail(new ElevenLabsError('Out of credit',402));assert.equal((await f.send(music)).status,402);assert.equal(f.rows.length,0);f.fail(null);assert.equal((await f.send(music)).status,200);assert.equal(f.calls,2);
});

test('v4 delivery cues preserve every original word and reject markup, edits, invalid indices and excessive cues',async()=>{
 const {insertDeliveryCues}=await import('../src/lib/elevenlabs-delivery.ts');
 const original='Sometimes being intelligent is a curse.\nYou understand the game.';
 const tagged=insertDeliveryCues(original,[{beforeWord:0,tag:'quiet, measured narration'},{beforeWord:6,tag:'lower, thoughtful'}]);
 assert.equal(tagged.replace(/\[[^\]]+\] /g,''),original);
 assert.match(tagged,/\[lower, thoughtful\] You/);
 assert.throws(()=>insertDeliveryCues('Hello <break time="1s"/> there',[]),/SSML/);
 for(const cues of [[{beforeWord:99,tag:'sad'}],[{beforeWord:0,tag:'<break>'}],[{beforeWord:0,tag:'sad'},{beforeWord:0,tag:'happy'}]])assert.throws(()=>insertDeliveryCues(original,cues));
 const narration=audioRequest.parse({kind:'narration',name:'Test',projectId:project,text:tagged,voiceId:'voice',confirmed:true});
 assert.equal(narration.model,'eleven_v4');assert.equal(narration.stability,0.5);assert.equal(narration.similarity,0.75);
 assert.equal(audioRequest.safeParse({...narration,model:'eleven_v3'}).success,false);
 assert.equal(audioRequest.safeParse({...narration,speed:1.2}).success,false);
});

async function platformVoiceFixture(){
 const {designRequest,saveVoiceRequest}=await import('../src/lib/server/elevenlabs.ts');
 const rows=[],calls=[];let failSave=false,failDesign=false;
 const source={id:project,name:'Nora',status:'ready',voice_description:'A warm British narrator with a gentle, thoughtful delivery.',sample_text:'Every story begins with a choice. Take a breath, trust your instincts, and let the next moment reveal itself.'};
 const db={from(table){let filters=[],patch,insert,deleted=false;const q={select(){return q;},eq(k,v){filters.push([k,v]);return q;},update(v){patch=v;return q;},insert(v){insert=v;return q;},delete(){deleted=true;return q;},maybeSingle:()=>finish(),single:()=>finish(),then(resolve,reject){return finish().then(resolve,reject);}};
 async function finish(){if(insert){if(rows.some(r=>r.id===insert.id))return{error:{code:'23505'}};rows.push({...insert});return{error:null};}const target=table==='comfyTR_platform_voices'?[source]:rows;const row=target.find(r=>filters.every(([k,v])=>r[k]===v));if(row&&patch)Object.assign(row,patch);if(row&&deleted)rows.splice(rows.indexOf(row),1);return{data:row?{...row}:null,error:null};}return q;}};
 const shared={elevenOwner:async()=>({user:{id:owner},client:db}),boundedJson:request=>request.json(),elevenError:error=>Response.json({error:error.message},{status:error.status??503})};
 const api=await load('../src/app/api/elevenlabs/voices/route.ts',{
 '@/lib/server/admin':{adminClient:()=>db},'@/lib/server/elevenlabs':{designRequest,saveVoiceRequest,elevenConfigured:()=>true,elevenSubscription:async()=>({instantCloning:true}),elevenRequest:async(path,body)=>{
 calls.push({path,body});if(path.startsWith('/v1/text-to-voice/design')){if(failDesign)throw new ElevenLabsError('Funding rejected',402);return Response.json({previews:[{generated_voice_id:'preview-nora',audio_base_64:Buffer.from([1,2,3]).toString('base64')}]});}
 if(path==='/v1/text-to-voice'){if(failSave)throw new ElevenLabsError('Unconfirmed provider result',503);return Response.json({voice_id:'persistent-nora-id'});}throw Error('Unexpected call');}},
 '@/lib/server/elevenlabs-id':{elevenAssetId},'@/lib/server/elevenlabs-voices':{readElevenVoiceState,writeElevenVoiceState,previewCandidates:async state=>state.candidates.map((_,index)=>({index,audioUrl:'https://private.test/sample'})),storeVoiceSample:async id=>`r2:audio/user/${id}/voice.wav`},
 '@/lib/server/video-storage':{uploadMedia:async()=>{},downloadMediaBounded:async()=>new Uint8Array([1,2,3])},'@/lib/elevenlabs':{ElevenLabsError},'../shared':shared});
 return {rows,calls,source,failSave(){failSave=true;},failDesign(value){failDesign=value;},send(body){return api.POST(new Request('https://clipweave.xyz/api/elevenlabs/voices',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}));}};
}
test('platform descriptions create one selected ElevenLabs ID and reuse it without changing the source voice',async()=>{
 const f=await platformVoiceFixture(),input={action:'platform-design',platformVoiceId:project,confirmed:true};
 const first=await f.send(input);assert.equal(first.status,200);const design=await first.json();assert.equal(design.candidates.length,1);
 assert.equal(f.calls[0].body.voice_description,f.source.voice_description);
 assert.equal((await f.send(input)).status,200);assert.equal(f.calls.length,1,'Cached previews must not be generated again');
 const save={action:'save',id:design.voice.id,candidate:0};assert.equal((await f.send(save)).status,200);assert.equal((await f.send(save)).status,200);
 assert.equal(f.calls.length,2,'Saving twice must not create another provider voice');
 const binding=readElevenVoiceState(f.rows[0].runpod_job_id);assert.equal(binding.platformVoiceId,project);assert.equal(binding.voiceId,'persistent-nora-id');assert.equal(f.source.status,'ready');
 assert.equal(f.rows[0].storage_path,`r2:audio/user/${f.rows[0].id}/voice.wav`);
});
test('an unconfirmed voice save cannot create another remote voice on retry',async()=>{
 const f=await platformVoiceFixture();const first=await(await f.send({action:'platform-design',platformVoiceId:project,confirmed:true})).json();f.failSave();
 const save={action:'save',id:first.voice.id,candidate:0};assert.equal((await f.send(save)).status,503);assert.equal((await f.send(save)).status,409);assert.equal(f.calls.length,2);
});


test('a confirmed voice-design funding rejection can be retried after funding without a stuck design record',async()=>{
 const f=await platformVoiceFixture(),body={action:'platform-design',platformVoiceId:project,confirmed:true};f.failDesign(true);
 assert.equal((await f.send(body)).status,402);assert.equal(f.rows.length,0);f.failDesign(false);assert.equal((await f.send(body)).status,200);assert.equal(f.calls.length,2);
});
