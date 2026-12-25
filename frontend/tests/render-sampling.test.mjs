import test from 'node:test';
import assert from 'node:assert/strict';
import {samplingSettings,assertSamplingSettings,assertSamplingGraph,normalizeSamplingWorkflow,renderLoras,NATURAL_MOTION_LORA,REF2VA_8STEP_LORA} from '../src/lib/render-sampling.ts';

test('default 16-step, 20-step baseline and Turbo use distinct matching settings',()=>{
 const standard=samplingSettings('ref2va-16step'),baseline=samplingSettings('baseline'),trial=samplingSettings('ref2va-turbo-8step');
 assert.deepEqual(standard,{steps:16,sampler:'res_multistep',scheduler:'beta',loras:[]});
 assert.deepEqual(baseline,{steps:20,sampler:'res_multistep',scheduler:'beta',loras:[]});
 assert.equal(trial.steps,8);assert.equal(trial.sampler,'euler');assert.equal(trial.scheduler,'simple');
 assert.deepEqual(trial.loras,[{name:REF2VA_8STEP_LORA,strength:1}]);assert.match(REF2VA_8STEP_LORA,/ref2v_turbo_8step/);
});

test('stale baseline pages are upgraded with the adapter and H3 sigma shifts together',()=>{
 for(const steps of [20,22]){
  const inputs={steps,sampler_name:'res_multistep',scheduler:'beta',model:['3',0],clips_json:JSON.stringify({clips:[{id:'c',validated:false}]})};
  const workflow={'1':{class_type:'MiniMaxH3Extender',inputs},'3':{class_type:'UNETLoader',inputs:{}}};
  normalizeSamplingWorkflow(workflow,'ref2va-turbo-8step');
  assert.equal(inputs.steps,8);assertSamplingSettings(inputs,'ref2va-turbo-8step');assertSamplingGraph(workflow,'ref2va-turbo-8step');
  assert.deepEqual(JSON.parse(inputs.clips_json).clips[0].loras,[{name:REF2VA_8STEP_LORA,strength:1}]);
  workflow['7'].inputs.shift_audio=99;
  assert.throws(()=>assertSamplingGraph(workflow,'ref2va-turbo-8step'),/sigma shifts/);
 }
});
test('unknown step counts or adapters are never silently changed into approved settings',()=>{
 for(const bad of [{steps:999},{steps:20,loras:[{name:'unexpected',strength:1}]}]){
  const inputs={steps:bad.steps,sampler_name:'res_multistep',scheduler:'beta',model:['3',0],clips_json:JSON.stringify({clips:[{loras:bad.loras??[]}]})};
  const before=JSON.stringify(inputs);normalizeSamplingWorkflow({'1':{class_type:'MiniMaxH3Extender',inputs}},'ref2va-turbo-8step');
  assert.equal(JSON.stringify(inputs),before);
 }
});
test('server validation rejects arbitrary adapters and mismatched sampling settings',()=>{
 const active=samplingSettings();const input={steps:active.steps,sampler_name:active.sampler,scheduler:active.scheduler,
   clips_json:JSON.stringify({clips:[{loras:active.loras}]})};
 assert.doesNotThrow(()=>assertSamplingSettings(input));
 assert.throws(()=>assertSamplingSettings({...input,steps:999}),/sampling settings/);
 assert.throws(()=>assertSamplingSettings({...input,sampler_name:'unapproved'}),/sampling settings/);
 assert.throws(()=>assertSamplingSettings({...input,clips_json:JSON.stringify({clips:[{loras:[{name:'wrong-adapter',strength:1}]}]})}),/LoRA settings/);
 assert.throws(()=>assertSamplingSettings({...input,clips_json:JSON.stringify({clips:[{loras:active.loras,lora:{name:'legacy-adapter',strength:1}}]})}),/LoRA settings/);
});

test('natural motion stacks its approved repair adapter and rejects arbitrary strengths',()=>{
 const loras=renderLoras('ref2va-turbo-8step','natural');
 assert.deepEqual(loras,[{name:REF2VA_8STEP_LORA,strength:1},{name:NATURAL_MOTION_LORA,strength:0.5}]);
 const inputs={steps:8,sampler_name:'euler',scheduler:'simple',clips_json:JSON.stringify({clips:[{loras}]})};
 assert.doesNotThrow(()=>assertSamplingSettings(inputs,'ref2va-turbo-8step','natural'));
 assert.throws(()=>assertSamplingSettings(inputs,'ref2va-turbo-8step'),/LoRA settings/);
 assert.deepEqual(renderLoras('ref2va-16step','natural'),[{name:NATURAL_MOTION_LORA,strength:0.5}]);
 loras[1].strength=2;
 assert.throws(()=>assertSamplingSettings({...inputs,clips_json:JSON.stringify({clips:[{loras}]})},'ref2va-turbo-8step','natural'),/LoRA settings/);
});

test('realism is independent of the optional motion test and defaults to no Turbo',async()=>{
 const {REALISM_PEOPLE_LORA,realismPrompt}=await import('../src/lib/render-sampling.ts');
 assert.deepEqual(renderLoras(),[]);
 for (const motion of ['none','natural']) {
  const loras=renderLoras('ref2va-turbo-8step',motion,true);
  assert.deepEqual(loras[1],{name:REALISM_PEOPLE_LORA,strength:1});
  assert.equal(loras.length,motion==='natural'?3:2);
  const inputs={steps:8,sampler_name:'euler',scheduler:'simple',clips_json:JSON.stringify({clips:[{loras}]})};
  assert.doesNotThrow(()=>assertSamplingSettings(inputs,'ref2va-turbo-8step',motion,true));
  assert.throws(()=>assertSamplingSettings(inputs,'ref2va-turbo-8step',motion,false),/LoRA settings/);
 }
 const prompt='subject_definitions:\nCharacter\nsummary:\n[reference generation] Natural movement.\ndetailed_description:\nScene';
 const triggered=realismPrompt(prompt,true);
 assert.match(triggered,/\[reference generation\] r34l1sm, Natural movement/);
 assert.equal(realismPrompt(triggered,true),triggered);assert.equal(realismPrompt(prompt,false),prompt);
});
