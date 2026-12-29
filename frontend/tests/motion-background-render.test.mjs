import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
import * as pipeline from '../src/lib/motion-pipeline-state.ts';
import * as planOptions from '../src/lib/motion-plan-options.ts';

const require=createRequire(import.meta.url);
const path=new URL('../src/app/api/motion-graphics/render/route.ts',import.meta.url);
const code=ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
const projectId='4b722715-b247-4270-8641-82a3988544ca';
const source=[{path:'src/Root.tsx',content:'saved source'}];
function fixture(t,{paid=false}={}){
 const env={VASTAI_API_KEY:process.env.VASTAI_API_KEY,VAST_MOTION_ENDPOINT_ID:process.env.VAST_MOTION_ENDPOINT_ID};
 process.env.VASTAI_API_KEY='test';process.env.VAST_MOTION_ENDPOINT_ID='12';
 t.after(()=>{for(const[k,v]of Object.entries(env))if(v===undefined)delete process.env[k];else process.env[k]=v;});
 const session={project_id:projectId,updated_at:'2020-01-01T00:00:00Z',current_revision:0,render_cache:null,narration_manifest:{words:[],duration:10},narration_text:null,creative_plan:{scenes:[{title:'Intro',animate:false}]},background_audio_enabled:false};
 const tasks=[],snapshots=[];let generations=0,submissions=0,claims=0,failSubmit=false,onSubmit=()=>{};
 const db={from(table){let patch,filters=[];
  const q={select(){return q;},eq(k,v){filters.push([k,v]);return q;},not(){return q;},order(){return q;},limit(){return q;},update(v){patch=v;return q;},insert(){claims++;return Promise.resolve({error:null});},async maybeSingle(){return result();},then(a,b){return Promise.resolve(result()).then(a,b);}};
  function result(){
   if(table==='comfyTR_motion_graphics_projects'){
    if(patch){const matches=filters.every(([k,v])=>k==='updated_at'?session.updated_at===v:k==='render_cache->>pipeline_started_at'?session.render_cache?.pipeline_started_at===v:true);
     if(!matches)return {data:null,error:null};
     Object.assign(session,structuredClone(patch));snapshots.push(structuredClone(session.render_cache));return {data:{project_id:projectId},error:null};}
    return {data:structuredClone(session),error:null};
   }
   return {data:null,count:0,error:null};
  }return q;}};
 const deps={
  'server-only':{},'next/server':{after:fn=>tasks.push(fn)},'@/lib/motion-pipeline-state':pipeline,'@/lib/motion-plan-options':planOptions,
  '@/lib/server/admin':{adminClient:()=>db},'@/lib/server/billing-access':{isPlatformAdmin:()=>!paid},
  '@/lib/server/exchange-rate':{liveNgnPerUsd:async()=>1500},'@/lib/server/fal-audio':{falBalance:async()=>10,falBalanceSufficient:()=>true},
  '../shared':{checkOrigin(){},authorizedProject:async()=>({user:{id:'owner'},project:{story:'Ad'},references:[]}),apiError:error=>Response.json({error:error.message},{status:503})},
  '@/lib/server/motion-graphics':{generateSceneImages:async()=>[{sceneIndex:0,storagePath:'r2:image'}],generateSceneVideos:async()=>[],generateBackgroundAudio:async()=>undefined,generateRemotionFiles:async()=>{generations++;return source;}},
  '@/lib/server/motion-graphics-worker':{submitMotionRender:async input=>{submissions++;assert.deepEqual(session.render_cache.files,source);assert.deepEqual(input.files,source);assert.equal(session.render_cache.pipeline_step,'render');onSubmit();if(failSubmit)throw Error('Worker unavailable');return{id:'version',jobId:'job'};}},
 };
 const module={exports:{}};new Function('require','module','exports',code)(name=>Object.hasOwn(deps,name)?deps[name]:require(name),module,module.exports);
 return {session,tasks,snapshots,get generations(){return generations;},get submissions(){return submissions;},get claims(){return claims;},set failSubmit(v){failSubmit=v;},set onSubmit(fn){onSubmit=fn;},post:signal=>module.exports.POST(new Request('http://localhost/api/motion-graphics/render',{method:'POST',signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({projectId,backgroundAudioEnabled:false})}))};
}

test('acknowledge and persist an attempt before background preparation; browser disconnect cannot cancel it',async t=>{
 const f=fixture(t);const controller=new AbortController();const response=await f.post(controller.signal);
 assert.equal(response.status,202);assert.equal(f.generations,0);assert.equal(f.session.render_cache.pipeline_step,'images');assert.equal(f.tasks.length,1);
 await response.body.cancel();controller.abort();await f.tasks[0]();
 assert.equal(f.generations,1);assert.equal(f.submissions,1);assert.deepEqual(f.session.render_cache.files,source);
 assert.equal(f.session.render_cache.pipeline_step,undefined);assert.equal(f.session.render_cache.pipeline_error,undefined);
});

test('submission failure survives reload with source/media and a retry reuses them without another generation',async t=>{
 const f=fixture(t);f.failSubmit=true;assert.equal((await f.post()).status,202);await f.tasks.shift()();
 const restored=JSON.parse(JSON.stringify(f.session.render_cache));
 assert.equal(restored.pipeline_step,undefined);assert.equal(restored.pipeline_error,'Worker unavailable');assert.equal(restored.pipeline_failed_step,'render');assert.deepEqual(restored.files,source);assert.equal(restored.sceneImages.length,1);
 f.failSubmit=false;assert.equal((await f.post()).status,202);assert.equal(f.session.render_cache.pipeline_error,undefined);assert.deepEqual(f.session.render_cache.files,source);await f.tasks.shift()();
 assert.equal(f.generations,1);assert.equal(f.submissions,2);assert.equal(f.session.render_cache.pipeline_error,undefined);
});

test('concurrent starts claim one attempt before consuming a free render',async t=>{
 const f=fixture(t,{paid:true});const responses=await Promise.all([f.post(),f.post()]);
 assert.deepEqual(responses.map(r=>r.status).sort(),[202,409]);assert.equal(f.tasks.length,1);assert.equal(f.claims,1);
});

test('a worker acknowledgement cannot overwrite a newer pipeline snapshot',async t=>{
 const f=fixture(t);f.onSubmit=()=>{f.session.render_cache={pipeline_started_at:'newer',pipeline_step:'images',files:[{path:'new'}]};};
 assert.equal((await f.post()).status,202);await f.tasks.shift()();
 assert.equal(f.session.render_cache.pipeline_started_at,'newer');assert.deepEqual(f.session.render_cache.files,[{path:'new'}]);
});

test('changed director options are rejected before claiming or charging for a render',async t=>{
 const f=fixture(t,{paid:true});f.session.creative_plan.renderOptions={backgroundAudioEnabled:true,animateScenes:false};
 const response=await f.post();assert.equal(response.status,409);assert.equal((await response.json()).code,'PLAN_SETTINGS_CHANGED');
 assert.equal(f.tasks.length,0);assert.equal(f.claims,0);assert.equal(f.submissions,0);assert.equal(f.session.render_cache,null);
});
