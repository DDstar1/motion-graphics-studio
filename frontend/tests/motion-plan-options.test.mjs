import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {approveMotionPlan,motionRenderOptionsChanged,readMotionRenderOptions} from '../src/lib/motion-plan-options.ts';

test('stored plan options require both booleans and legacy plans remain readable',()=>{
 for(const plan of [null,{},[],{renderOptions:null},{renderOptions:{animateScenes:false}},{renderOptions:{backgroundAudioEnabled:'false',animateScenes:false}}])assert.equal(readMotionRenderOptions(plan),null);
 const plan={renderOptions:{backgroundAudioEnabled:false,animateScenes:true}};
 assert.deepEqual(readMotionRenderOptions(plan),plan.renderOptions);
 assert.equal(motionRenderOptionsChanged(plan,plan.renderOptions),false);
 assert.equal(motionRenderOptionsChanged(plan,{backgroundAudioEnabled:true,animateScenes:true}),true);
 assert.equal(motionRenderOptionsChanged(plan,{backgroundAudioEnabled:false,animateScenes:false}),true);
 assert.equal(motionRenderOptionsChanged({},plan.renderOptions),false);
});

// Exercise the actual director function with only the remote AI/storage/telemetry mocked.
const source=readFileSync(new URL('../src/lib/server/motion-graphics.ts',import.meta.url),'utf8');
const ast=ts.createSourceFile('motion.ts',source,ts.ScriptTarget.Latest,true);
const fn=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='makeCreativePlan');
const code=ts.transpileModule(fn.getText(ast).replace(/^export /,''),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
for(const backgroundAudioEnabled of [false,true])for(const animateScenes of [false,true])test(`director receives and obeys music=${backgroundAudioEnabled}, backgrounds=${animateScenes}`,async()=>{
 let request;
 const raw={title:'Ad',scenes:[{title:'Intro',startWord:0,endWord:1,animate:true,animationPrompt:'Move camera'}]};
 const generate=new Function('approveMotionPlan','signedMediaUrl','motionSkillCatalogForPlanner','tracked','withRetry','client','MOTION_GRAPHICS_PLAN_MODEL','zodTextFormat','creativePlanSchema','aiCallOptions','flushAiObservability','recordUsage',code+';return makeCreativePlan;')(
  approveMotionPlan,async()=>'',()=>'',async(_c,_a,fn)=>fn(()=>{}),async fn=>fn(),()=>({responses:{parse:async value=>{request=value;return{output_parsed:structuredClone(raw)};}}}),'test',()=>({}),{parse:v=>v},()=>({}),async()=>{},async()=>{});
 const options={backgroundAudioEnabled,animateScenes};
 const result=await generate({prompt:'Ad',narration:null,duration:2,words:[],references:[],renderOptions:options},{});
 assert.deepEqual(JSON.parse(request.input[0].content[0].text).renderOptions,options);
 assert.deepEqual(result.renderOptions,options);
 assert.equal(result.scenes[0].animate,animateScenes);
 assert.equal(result.scenes[0].animationPrompt,animateScenes?'Move camera':null);
 assert.equal(raw.scenes[0].animate,true);
 assert.ok(request.instructions.includes(backgroundAudioEnabled?'Music and sound effects are ON':'Music and sound effects are OFF'));
 assert.ok(request.instructions.includes(animateScenes?'background video selectively':'Generated animated backgrounds are OFF'));
});
