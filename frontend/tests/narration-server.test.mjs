import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import ts from 'typescript';
import {elevenAssetId} from '../src/lib/server/elevenlabs-id.ts';
import {ElevenLabsError,elevenProviderError} from '../src/lib/elevenlabs.ts';
import {alignedNarrationWords,spokenTextIdentity} from '../src/lib/narration-workflow.ts';
import {insertDeliveryCues} from '../src/lib/elevenlabs-delivery.ts';
const require=createRequire(import.meta.url);
let sequence=0;
async function load(file,deps){
 const key=`narration-server-${sequence++}`;globalThis[key]=deps;
 let code=ts.transpileModule(await readFile(new URL(file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
 code=code.replace(/import ["']server-only["'];\s*/g,'').replace(/import\s+(\{[^;]+?\})\s+from\s+["']([^"']+)["'];/g,(statement,bindings,specifier)=>{
  if(Object.hasOwn(deps,specifier))return `const ${bindings.replace(/\bas\b/g,':')}=globalThis[${JSON.stringify(key)}][${JSON.stringify(specifier)}];`;
  if(specifier==='zod')return `import ${bindings} from ${JSON.stringify(pathToFileURL(require.resolve('zod')).href)};`;
  if(['@/lib/request-origin','../request-origin.ts'].includes(specifier))return `import ${bindings} from ${JSON.stringify(new URL('../src/lib/request-origin.ts',import.meta.url).href)};`;
  if(specifier.startsWith('node:'))return statement;
  throw Error('Missing test dependency '+specifier);
 });
 return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}#${key}`);
}
const owner='10000000-0000-4000-8000-000000000001',project='20000000-0000-4000-8000-000000000002';
async function fixture(){
 const rows=[],objects=new Map(),events=[];let failure,allowed=true,calls=0;
 const db={from(){let filters=[],patch,remove=false;const q={select(){return q;},eq(k,v){filters.push([k,v]);return q;},update(value){patch=value;return q;},delete(){remove=true;return q;},maybeSingle:()=>done(),single:()=>done(),then(resolve,reject){return done().then(resolve,reject);}};
 async function done(){const row=rows.find(row=>filters.every(([k,v])=>row[k]===v));if(row&&patch)Object.assign(row,patch);if(row&&remove)rows.splice(rows.indexOf(row),1);return{data:row??null,error:null};}return q;},async rpc(_name,args){if(rows.some(r=>r.id===args.p_id))return{error:{code:'23505'}};rows.push({id:args.p_id,owner_id:args.p_owner,name:args.p_name,status:'pending'});return{data:true,error:null};}};
 const api=await load('../src/lib/server/narration-audio.ts',{
  './admin.ts':{adminClient:()=>db},'./elevenlabs-id.ts':{elevenAssetId},
  './elevenlabs.ts':{elevenRequest:async()=>{calls++;if(failure)throw failure;const text='Keep going.';return Response.json({audio_base64:Buffer.from('audio-fixture').toString('base64'),alignment:{characters:[...text],character_start_times_seconds:[...text].map((_,i)=>i*.1),character_end_times_seconds:[...text].map((_,i)=>(i+1)*.1)}},{headers:{'character-cost':'11'}});}},
  './narration-catalog.ts':{requirePublicNarrationVoice:async()=>{events.push('voice');if(!allowed)throw new ElevenLabsError('Unavailable',503);return{name:'Callum'};}},
  './elevenlabs-budget.ts':{reserveElevenCredits:async()=>{events.push('reserve');if(!allowed)throw new ElevenLabsError('Unavailable',503);},settleElevenCredits:async(_id,outcome)=>events.push(outcome),reportElevenUnavailable:async()=>events.push('blocked')},
  './background-sounds.ts':{BACKGROUND_SOUNDS_TABLE:'sounds',soundForClient:async row=>({id:row.id,duration:row.duration})},
  './normalize-background-audio.ts':{normalizeBackgroundAudio:async bytes=>({bytes,duration:2})},
  './video-storage.ts':{downloadMediaBounded:async path=>{if(!objects.has(path))throw Error('Missing object');return objects.get(path);},uploadMedia:async(path,value)=>objects.set(path,value),deleteMedia:async paths=>paths.forEach(path=>objects.delete(path))},
  '../elevenlabs.ts':{ElevenLabsError},'../narration-workflow.ts':{alignedNarrationWords,spokenTextIdentity},
  './elevenlabs-delivery.ts':{prepareElevenDelivery:async()=>({cues:[]})},'../elevenlabs-delivery.ts':{insertDeliveryCues},
 });
 return{api,rows,objects,events,get calls(){return calls;},set failure(value){failure=value;},set allowed(value){allowed=value;}};
}
test('saved narration remains reusable when new purchases are unavailable, without catalogue, credit or provider calls',async()=>{
 const f=await fixture();const first=await f.api.createNarrationAudio(owner,project,'Keep going.','callum','A forest.');
 assert.equal(first.reused,false);assert.equal(f.calls,1);assert.deepEqual(f.events,['voice','reserve','spent']);
 f.allowed=false;const previousEvents=f.events.length;
 const reused=await f.api.createNarrationAudio(owner,project,'Keep going.','callum','Changed visuals.');
 assert.equal(reused.reused,true);assert.equal(reused.sound.id,first.sound.id);assert.equal(f.calls,1);assert.equal(f.events.length,previousEvents);
 await assert.rejects(f.api.readNarrationManifest(owner,'30000000-0000-4000-8000-000000000003',first.sound.id),/does not belong/);
});
test('unconfirmed provider outcomes keep their durable operation and never purchase the same narration twice',async()=>{
 const f=await fixture();f.failure=new ElevenLabsError('Unconfirmed request',503);
 await assert.rejects(f.api.createNarrationAudio(owner,project,'Keep going.','callum',''),/Unconfirmed/);
 assert.equal(f.rows.length,1);assert.equal(f.calls,1);assert.deepEqual(f.events,['voice','reserve']);
 f.failure=undefined;
 await assert.rejects(f.api.createNarrationAudio(owner,project,'Keep going.','callum',''),/unconfirmed/);
 assert.equal(f.calls,1);
});
test('a confirmed quota rejection releases the operation and disables new requests globally',async()=>{
 const f=await fixture();f.failure=elevenProviderError(402,'quota_exceeded');
 await assert.rejects(f.api.createNarrationAudio(owner,project,'Keep going.','callum',''),/allowance/);
 assert.equal(f.rows.length,0);assert.deepEqual(f.events,['voice','reserve','blocked','rejected']);
});
test('the public catalogue route permits signed-in nonowners without exposing subscription balances',async()=>{
 const api=await load('../src/app/api/narration/catalog/route.ts',{
  '@/lib/server/render-auth':{authenticatedClient:async()=>({user:{id:owner,email:'member@example.com'}})},
  '@/lib/server/narration-catalog':{narrationCatalogue:async()=>({available:false,voices:[{id:'stock',name:'Callum'}],message:'Temporarily unavailable'})},
  '@/app/api/elevenlabs/shared':{elevenError:e=>Response.json({error:e.message},{status:401})},
 });
 const response=await api.GET(new Request('https://clipweave.xyz/api/narration/catalog'));
 assert.equal(response.status,200);const body=await response.json();assert.equal(body.available,false);assert.equal(body.subscription,undefined);assert.equal(body.limit,undefined);
});
test('narration updates require same-origin explicit consent and use the authenticated account',async()=>{
 let updates=0;
 const api=await load('../src/app/api/narration/clips/[id]/route.ts',{
  '@/lib/server/render-auth':{authenticatedClient:async()=>({user:{id:owner}})},
  '@/lib/server/clip-narration':{clipNarrationForClient:async()=>({state:'ready'}),updateClipNarration:async(account,id)=>{updates++;assert.equal(account,owner);assert.equal(id,project);return{reused:true};}},
  '@/app/api/elevenlabs/shared':{boundedJson:r=>r.json(),elevenError:e=>Response.json({error:e.message},{status:e.status??400})},'@/lib/elevenlabs':{ElevenLabsError},
 });
 const send=(origin,confirmed)=>api.POST(new Request('https://clipweave.xyz/api/narration/clips/'+project,{method:'POST',headers:{origin,'Content-Type':'application/json'},body:JSON.stringify({confirmed})}),{params:Promise.resolve({id:project})});
 assert.equal((await send('https://attacker.test',true)).status,403);assert.equal(updates,0);
 assert.equal((await send('https://clipweave.xyz',false)).status,400);assert.equal(updates,0);
 assert.equal((await send('https://clipweave.xyz',true)).status,200);assert.equal(updates,1);
});
test('missing or changed projects are rejected before narration extraction or paid preparation',async()=>{
 let projectRow=null,extractions=0,purchases=0;
 const query={select(){return this;},eq(){return this;},async maybeSingle(){return{data:projectRow,error:null};}};
 const api=await load('../src/lib/server/narration-plan.ts',{
  './admin.ts':{adminClient:()=>({from:()=>query})},
  './narration-audio.ts':{createNarrationAudio:async()=>{purchases++;}},
  './narration-extraction.ts':{extractNarrationPrompt:async()=>{extractions++;return{text:'Keep going.',visuals:''};}},
  '../narration-workflow.ts':{narrationBeats:()=>[],spokenTextIdentity},
  '../clip-dialogue.ts':{spokenLines:()=>[]},'../elevenlabs.ts':{ElevenLabsError},
 });
 const input=()=>({project:{id:project,story:'Keep going.'}});
 await assert.rejects(api.prepareNarrationPlan(owner,input(),true),/not found/);
 projectRow={id:project,project_kind:'narration',story:'New story.'};
 await assert.rejects(api.prepareNarrationPlan(owner,input(),true),/story changed/);
 assert.equal(extractions,0);assert.equal(purchases,0);
});
test('an unchanged shared narration segment never triggers a replacement purchase on manifest failure',async()=>{
 let purchases=0;
 const audio={soundId:'30000000-0000-4000-8000-000000000003',sourceOffset:0,duration:2,text:'Keep going.',voiceId:'callum'};
 const clip={id:'clip',project_id:project,technical_prompt:'<d>Keep going.</d>',duration:10,narrator_voice:{audio}};
 const db={from(table){const q={select(){return q;},eq(){return q;},in(){return q;},limit(){return Promise.resolve({data:[],error:null});},async maybeSingle(){return{data:table==='comfyTR_clips'?clip:{id:audio.soundId,status:'ready',storage_path:`r2:audio/background-sounds/${owner}/${audio.soundId}/narration.m4a`},error:null};},async single(){return{data:{id:project,project_kind:'narration',default_narrator_voice:{name:'Callum',engine:'elevenlabs',elevenVoiceId:'callum'}},error:null};}};return q;}};
 const api=await load('../src/lib/server/clip-narration.ts',{
  './admin.ts':{adminClient:()=>db},
  './narration-audio.ts':{createNarrationAudio:async()=>{purchases++;},readNarrationManifest:async()=>{throw Error('Temporary storage failure');}},
  './background-sounds.ts':{soundForClient:async row=>row},
  './narration-preview.ts':{narrationPreview:async()=>({audioUrl:'/bounded-preview.m4a',playbackOffset:0})},
  '../elevenlabs.ts':{generatedAudioDetails:()=>({kind:'narration',projectId:project}),ElevenLabsError},
  '../narration-workflow.ts':{narrationBeats:()=>[],spokenTextIdentity},'../clip-dialogue.ts':{spokenLines:()=>['Keep going.']},
 });
 assert.equal((await api.clipNarrationForClient(owner,'clip')).state,'unavailable');
 await assert.rejects(api.updateClipNarration(owner,'clip'),/Temporary storage failure/);
 assert.equal(purchases,0);
});
test('ready playback uses canonical approved boundaries and never exposes a full recording fallback',async()=>{
 const soundId='30000000-0000-4000-8000-000000000003';
 const candidate={soundId,sourceOffset:.009,duration:2.009,text:'Keep going.',voiceId:'callum'};
 const clip={id:'clip',project_id:project,technical_prompt:'<d>Keep going.</d>',duration:10,narrator_voice:{audio:candidate}};
 const sound={id:soundId,status:'ready',storage_path:`r2:audio/background-sounds/${owner}/${soundId}/narration.m4a`};
 const db={from(table){const q={select(){return q;},eq(){return q;},async maybeSingle(){return{data:table==='comfyTR_clips'?clip:sound,error:null};},async single(){return{data:{id:project,project_kind:'narration',default_narrator_voice:{name:'Callum',engine:'elevenlabs',elevenVoiceId:'callum'}},error:null};}};return q;}};
 const previews=[];
 const api=await load('../src/lib/server/clip-narration.ts',{
  './admin.ts':{adminClient:()=>db},
  './narration-audio.ts':{createNarrationAudio:async()=>{throw Error('Playback cannot buy audio');},readNarrationManifest:async()=>({voice:'callum',text:'Keep going.',duration:2,words:[{text:'Keep',start:0,end:.5,from:0,to:4},{text:'going',start:.6,end:1.5,from:5,to:10}]})},
  './background-sounds.ts':{soundForClient:async()=>({audioUrl:'/full-recording'})},
  './narration-preview.ts':{narrationPreview:async(_owner,_path,audio)=>{previews.push(audio);return{audioUrl:'/bounded-preview',playbackOffset:0};}},
  '../elevenlabs.ts':{generatedAudioDetails:()=>({kind:'narration',projectId:project}),ElevenLabsError},
  '../narration-workflow.ts':{narrationBeats:(await import('../src/lib/narration-workflow.ts')).narrationBeats,spokenTextIdentity},
  '../clip-dialogue.ts':{spokenLines:()=>['Keep going.']},
 });
 const result=await api.clipNarrationForClient(owner,'clip');
 assert.equal(result.state,'ready');assert.equal(result.sound.audioUrl,'/bounded-preview');assert.equal(result.playbackOffset,0);
 assert.equal(previews[0].sourceOffset,0);assert.equal(previews[0].duration,2);
 candidate.sourceOffset=50;
 const invalid=await api.clipNarrationForClient(owner,'clip');
 assert.equal(invalid.state,'unavailable');assert.equal(invalid.sound,null);assert.equal(previews.length,1);
});

test('saved pasted narration tolerates schema-trimmed outer whitespace without hiding real edits',async()=>{
 let extracted=0;
 const query={select(){return this;},eq(){return this;},in(){return this;},limit(){return Promise.resolve({data:[],error:null});},async maybeSingle(){return{data:{id:project,project_kind:'narration',story:' \nKeep going.\r\n',default_narrator_voice:null},error:null};}};
 const api=await load('../src/lib/server/narration-plan.ts',{
  './admin.ts':{adminClient:()=>({from:()=>query})},
  './narration-audio.ts':{createNarrationAudio:async()=>{throw Error('No audio purchase expected');}},
  './narration-extraction.ts':{extractNarrationPrompt:async text=>{extracted++;assert.equal(text,'Keep going.');return{text,visuals:''};}},
  '../narration-workflow.ts':{narrationBeats:()=>[],spokenTextIdentity},
  '../clip-dialogue.ts':{spokenLines:()=>[]},'../elevenlabs.ts':{ElevenLabsError},
 });
 await api.prepareNarrationPlan(owner,{project:{id:project,story:'Keep going.'}},false);
 assert.equal(extracted,1);
 await assert.rejects(api.prepareNarrationPlan(owner,{project:{id:project,story:'Keep moving.'}},false),/story changed/);
 assert.equal(extracted,1);
});

test('ElevenLabs estimate follows extraction and no audio purchase occurs until that exact text is approved',async()=>{
 let extractions=0,purchases=0;
 const text='Keep going.';
 const query={select(){return this;},eq(){return this;},in(){return this;},limit(){return Promise.resolve({data:[],error:null});},async maybeSingle(){return{data:{id:project,project_kind:'narration',story:'Visual instructions. Narrator says: "Keep going."',default_narrator_voice:{engine:'elevenlabs',elevenVoiceId:'voice'}},error:null};}};
 const api=await load('../src/lib/server/narration-plan.ts',{
  './admin.ts':{adminClient:()=>({from:()=>query})},
  './narration-audio.ts':{createNarrationAudio:async()=>{purchases++;return{manifest:{text,words:[],duration:2},sound:{id:'sound'}};}},
  './narration-extraction.ts':{extractNarrationPrompt:async()=>{extractions++;return{text,visuals:'Visual instructions.'};}},
  '../narration-workflow.ts':{narrationBeats:()=>[],spokenTextIdentity},
  '../clip-dialogue.ts':{spokenLines:()=>[]},'../elevenlabs.ts':{ElevenLabsError},
 });
 const input=()=>({project:{id:project,story:'Visual instructions. Narrator says: "Keep going."'}});
 await assert.rejects(api.prepareNarrationPlan(owner,input(),false),e=>{
  assert.equal(e.narrationEstimate.text,text);assert.equal(e.narrationEstimate.characters,text.length);
  assert.equal(e.narrationEstimate.credits,Math.ceil((spokenTextIdentity(text).length+500)*2));return true;
 });
 assert.equal(extractions,1);assert.equal(purchases,0);
 await assert.rejects(api.prepareNarrationPlan(owner,input(),true,'Different narration.'),e=>Boolean(e.narrationEstimate));
 assert.equal(purchases,0);
 await api.prepareNarrationPlan(owner,input(),true,text,true);assert.equal(purchases,0);
 await api.prepareNarrationPlan(owner,input(),true,text);assert.equal(purchases,1);
});
