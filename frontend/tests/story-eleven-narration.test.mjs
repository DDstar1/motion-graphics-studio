import test from 'node:test';
import assert from 'node:assert/strict';
import {assembleH3Workflow} from '../src/lib/render-workflow.ts';
import {elevenNarrationOverlay,withoutNarratorLines} from '../src/lib/narration-workflow.ts';

const id='11111111-1111-4111-8111-111111111111';
const ref={id:'shop',name:'Shop',description:'A small export shop',category:'Location',url:'',storagePath:'r2:references/owner/shop/original.jpg'};
const words='Buyers want proof you can deliver.';
const eleven={source:'platform',id,name:'Sarah',engine:'elevenlabs',elevenVoiceId:'voice-1'};
const clip={id:'clip',title:'What Buyers Need',description:'A busy warehouse at dawn. The narrator says: “Buyers want proof you can deliver.”',
  technicalPrompt:`A busy warehouse at dawn. The unseen narrator (S2), an off-screen calm voice, says in an off-screen voiceover: <n>[English] ${words}</n> Her lips remain closed.\n\noverall_soundscape: Forklifts hum and rain taps the roof.`,voiceMode:'narration',duration:13,referenceIds:['shop'],
  status:'draft',image:'',continuesPrevious:false,
  narratorVoice:{...eleven,audio:{soundId:'22222222-2222-4222-8222-222222222222',voiceId:'voice-1',text:words,sourceOffset:0,duration:6.6}}};
const story={id:'project',title:'Story',story:words,kind:'scene',ratio:'9:16',style:'Animated',defaultNarratorVoice:eleven,
  image:'',referenceIds:['shop'],clips:[clip],updatedAt:new Date().toISOString()};

test('Story narration clips keep their sound and length; legacy narration still mutes and trims',()=>{
  const story={trimToNarration:false,muteOriginal:false},legacy={trimToNarration:true,muteOriginal:true};
  assert.deepEqual(elevenNarrationOverlay('scene','narration','elevenlabs'),story);
  assert.deepEqual(elevenNarrationOverlay('idea','narration','elevenlabs'),story);
  assert.deepEqual(elevenNarrationOverlay('narration','narration','elevenlabs'),legacy);
  assert.deepEqual(elevenNarrationOverlay('narration',null,'elevenlabs'),legacy);
});

test('only the sentence carrying narrator words is removed',()=>{
  const mina='The lantern remains steady in her hands. The unseen narrator (S2), an off-screen calm voice, says in an off-screen voiceover: <n>[English] The lantern must reach the shrine before sunrise.</n> Mina\'s lips remain completely closed. Nobody on screen speaks.';
  assert.equal(withoutNarratorLines(mina),"The lantern remains steady in her hands. Mina's lips remain completely closed. Nobody on screen speaks.");
  assert.equal(withoutNarratorLines('First line.\n<n>Alone.</n>\nNext line.'),'First line.\n\nNext line.');
});

test('Standard narration, dialogue and mixed Story clips keep their own sound',()=>{
  assert.equal(elevenNarrationOverlay('scene','narration','native'),null);
  assert.equal(elevenNarrationOverlay('scene','narration',undefined),null);
  assert.equal(elevenNarrationOverlay('narration','narration','native'),null);
  assert.equal(elevenNarrationOverlay('scene','dialogue','elevenlabs'),null);
  assert.equal(elevenNarrationOverlay('scene','mixed','elevenlabs'),null);
});

test('an ElevenLabs Story narration clip gets no narrator words or sample, but keeps its soundscape',async()=>{
  const r=await assembleH3Workflow(story,clip,[ref]);
  assert.equal(r.audios.length,0);
  const prompt=r.workflow['100'].inputs.value;
  assert.doesNotMatch(prompt,/Buyers want proof|<n>|unseen narrator/);
  assert.match(prompt,/Her lips remain closed\./);
  assert.match(prompt,/overall_soundscape: Forklifts hum/);
  assert.match(prompt,/No narrator or voiceover is heard.*Keep the ambient sound and music/);
  assert.doesNotMatch(prompt,/natural, clear narrator voice/);
  assert.doesNotMatch(prompt,/<Audio 1>/);
});

test('Standard Story narration still lets H3 speak the narration',async()=>{
  const standard={source:'generated',name:'Generated narrator',engine:'native'};
  const c={...clip,narratorVoice:null};
  const r=await assembleH3Workflow({...story,defaultNarratorVoice:standard,clips:[c]},c,[ref]);
  assert.match(r.workflow['100'].inputs.value,/natural, clear narrator voice/);
  assert.match(r.workflow['100'].inputs.value,/<n>\[English\] Buyers want proof/);
  assert.doesNotMatch(r.workflow['100'].inputs.value,/No narrator or voiceover is heard/);
});
