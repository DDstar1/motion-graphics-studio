import test from 'node:test';
import assert from 'node:assert/strict';
import {assembleH3Workflow} from '../src/lib/render-workflow.ts';
import {clipNarration,narrationEdit,effectiveNarrator,narratorPath,narrationGenerationError} from '../src/lib/narration.ts';
import {assignsSpeech} from '../src/lib/clip-dialogue.ts';
import {storyReadyPrefix} from '../src/lib/story-ready-prefix.ts';
import {duplicateProjectAsDraft,updateClip} from '../src/lib/studio-model.ts';
import {directorInputSchema} from '../src/lib/director-contract.ts';
const id='11111111-1111-4111-8111-111111111111';
const sample={source:'platform',id,name:'Calm narrator'};
const ref={id:'forest',name:'Forest',description:'Evening forest',category:'Location',url:'',storagePath:'r2:references/owner/forest/original.jpg'};
const clip={id:'clip',title:'Thought',description:'A forest. The narrator says: “Hello world.”',technicalPrompt:'A quiet forest. Off-screen narrator: <d>Hello world.</d>',narrationText:'Hello world.',duration:10,referenceIds:['forest'],status:'draft',image:'',continuesPrevious:false};
const project={id:'project',title:'Narrated story',story:'Hello world.',kind:'narration',ratio:'9:16',style:'Animated',defaultNarratorVoice:sample,image:'',referenceIds:['forest'],clips:[clip],updatedAt:new Date().toISOString()};
test('caption-only compilation cannot be ready in Narration mode even with a selected voice',()=>{
 const silent={...clip,description:'Caption: "Hello world."',technicalPrompt:'No speech or human voice.',narrationText:''};
 assert.match(narrationGenerationError('narration',silent),/compiled prompt has no spoken narration/);
 assert.equal(storyReadyPrefix([silent],['forest'],undefined,'narration').length,0);
 assert.equal(storyReadyPrefix([silent],['forest'],undefined,'idea').length,1);
 assert.equal(narrationGenerationError('narration',clip),null);
 assert.match(narrationGenerationError('narration',{...clip,technicalPrompt:clip.technicalPrompt+'\noverall_soundscape: No speech or human voice.'}),/conflicting audio instructions/);
 assert.equal(narrationGenerationError('narration',{...clip,technicalPrompt:clip.technicalPrompt+'\noverall_soundscape: No character dialogue. Keep off-screen narration.'}),null);
 assert.equal(assignsSpeech('No dialogue. The off-screen narrator says: “Hello world.”'),true);
 assert.equal(assignsSpeech('No speech or human voice. A caption reads “Hello world.”'),false);
});
test('narrator conditioning works with a location image and no character',async()=>{
 const r=await assembleH3Workflow(project,clip,[ref]);
 assert.equal(r.audios.length,1);assert.equal(r.audios[0].path,`platform/${id}/voice.wav`);
 assert.equal(r.images.length,1);assert.deepEqual(r.workflow['1'].inputs.ref_audio_1,['400',0]);
 const prompt=r.workflow['100'].inputs.value;
 assert.match(prompt,/<Audio 1> is the off-screen narrator/);assert.doesNotMatch(prompt,/@Off-screen narrator speaks/);
 assert.equal(JSON.parse(r.workflow['1'].inputs.clips_json).clips[0].prompt,prompt);
 assert.match(prompt,/<d>Hello world\.<\/d>/);
});
test('per-clip voice overrides the project without modifying image references',async()=>{
 const voice={source:'personal',id,name:'Private voice'};
 const changed=updateClip(project,clip.id,{narratorVoice:voice});
 assert.deepEqual(changed.clips[0].referenceIds,['forest']);
 const r=await assembleH3Workflow(changed,changed.clips[0],[ref]);
 assert.equal(r.audios[0].path,`personal/${id}/voice.wav`);
 assert.equal(effectiveNarrator(project,{...clip,narratorVoice:null}),sample);
});
test('generated narrator opts out of character voice samples and a project sample',async()=>{
 const c={...clip,narratorVoice:{source:'generated',name:'Generated'}};
 const r=await assembleH3Workflow(project,c,[{...ref,voiceStoragePath:'should-not-be-attached.wav'}]);
 assert.equal(r.audios.length,0);assert.match(r.workflow['100'].inputs.value,/off-screen narrator/);
});
test('uploaded narrator is independent and sample conditioning requires a visual reference',async()=>{
 const voice={source:'upload',name:'My voice',path:`r2:audio/references/${id}/${id}/voice.wav`};
 const r=await assembleH3Workflow({...project,defaultNarratorVoice:voice},clip,[ref]);
 assert.equal(r.audios[0].path,voice.path);
 await assert.rejects(()=>assembleH3Workflow({...project,referenceIds:[],clips:[{...clip,referenceIds:[]}]},{...clip,referenceIds:[]},[]),/visual reference image/);
});
test('narration edits preserve the visual brief, mark compilation pending, and use the latest compiled result',()=>{
 const patch=narrationEdit(clip,'A new thought.');
 assert.match(patch.pendingDescription,/A forest/);assert.match(patch.pendingDescription,/A new thought/);
 assert.equal(clipNarration({...clip,...patch}),'A new thought.');
 assert.equal(clipNarration({...clip,...patch,pendingDescription:undefined,technicalPrompt:'<d>Newly compiled words.</d>'}),'Newly compiled words.');
 const duplicate=duplicateProjectAsDraft({...project,clips:[{...clip,narratorVoice:sample}]});
 assert.equal(duplicate.kind,'narration');assert.deepEqual(duplicate.clips[0].narratorVoice,sample);
});
test('Director input retains project kind and exact per-clip narration',()=>{
 const parsed=directorInputSchema.parse({action:'revise',clipId:clip.id,project,references:[{...ref,url:'https://example.com/image.jpg'}]});
 assert.equal(parsed.project.kind,'narration');assert.equal(parsed.project.clips[0].narrationText,'Hello world.');
 assert.throws(()=>narratorPath({source:'personal',id:'../other',name:'Invalid'}),/valid narrator/);
});
test('narration omits motion repair from older projects while retaining Turbo and optional realism',async()=>{
 const {NATURAL_MOTION_LORA,REF2VA_8STEP_LORA,REALISM_PEOPLE_LORA,effectiveMotionAdapter}=await import('../src/lib/render-sampling.ts');
 const {REALISM_DIRECTION}=await import('../src/lib/visual-directions.ts');
 for(const style of ['Animated',REALISM_DIRECTION]){
  const r=await assembleH3Workflow({...project,style,motionAdapter:'natural'},clip,[ref]);
  const loras=JSON.parse(r.workflow['1'].inputs.clips_json).clips[0].loras;
  assert.equal(loras.some(l=>l.name===NATURAL_MOTION_LORA),false);
  assert.equal(loras.some(l=>l.name===REF2VA_8STEP_LORA),true);
  assert.equal(loras.some(l=>l.name===REALISM_PEOPLE_LORA),style===REALISM_DIRECTION);
 }
 assert.equal(effectiveMotionAdapter({kind:'scene',motionAdapter:'natural'}),'natural');
 assert.equal(effectiveMotionAdapter({kind:'idea',motionAdapter:'natural'}),'natural');
});
