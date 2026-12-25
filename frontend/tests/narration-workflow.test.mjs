import test from 'node:test';
import assert from 'node:assert/strict';
import { alignedNarrationWords, narrationBeats, narrationAudioState, spokenTextIdentity } from '../src/lib/narration-workflow.ts';
import { narrationFromSpans } from '../src/lib/server/narration-extraction.ts';
import { reserveElevenCredits, settleElevenCredits, elevenNarrationAvailable, reportElevenUnavailable } from '../src/lib/server/elevenlabs-budget.ts';
import { duplicateProjectAsDraft } from '../src/lib/studio-model.ts';

function memoryBudget(limit = 3000) {
 let state = null, revision = 0;
 const subscription = { active: true, used: 0, limit, nextReset: 1 };
 return { subscription, get state(){return state;}, runtime: {
  subscription: async()=>({...subscription}),
  read: async()=>state ? {value:structuredClone(state),etag:String(revision)} : null,
  write: async(next,expected)=>{if(expected!==(state?String(revision):null))return false;state=structuredClone(next);revision++;return true;},
 }};
}
test('concurrent users cannot both reserve the same remaining platform allowance', async()=>{
 const f=memoryBudget(2500);
 const results=await Promise.allSettled([reserveElevenCredits('user-a',900,f.runtime),reserveElevenCredits('user-b',900,f.runtime)]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 assert.equal(Object.keys(f.state.held).length,1);
 assert.equal(await elevenNarrationAvailable(900,f.runtime),false);
});
test('spent and uncertain requests remain accounted for while confirmed rejections release their allowance', async()=>{
 const f=memoryBudget(5000);
 await reserveElevenCredits('a',1000,f.runtime);
 await assert.rejects(reserveElevenCredits('a',1000,f.runtime),/unconfirmed/);
 await settleElevenCredits('a','spent',f.runtime);
 assert.equal(f.state.committed,1000);
 await reserveElevenCredits('b',500,f.runtime);
 await settleElevenCredits('b','rejected',f.runtime);
 assert.equal(f.state.committed,1000);assert.deepEqual(f.state.held,{});
 await reserveElevenCredits('unknown',1500,f.runtime);
 f.subscription.nextReset=2;
 assert.equal(await elevenNarrationAvailable(3000,f.runtime),false,'Unconfirmed outcomes survive the reset');
 assert.ok(f.state.held.unknown);
});
test('low credits, inactive subscriptions and confirmed billing failures disable new narration globally',async()=>{
 const f=memoryBudget(1000);
 assert.equal(await elevenNarrationAvailable(0,f.runtime),false);
 await assert.rejects(reserveElevenCredits('a',1,f.runtime),/temporarily unavailable/);
 f.subscription.limit=5000;await reserveElevenCredits('a',500,f.runtime);
 await reportElevenUnavailable(f.runtime);
 assert.equal(await elevenNarrationAvailable(1,f.runtime),false);
 await assert.rejects(reserveElevenCredits('b',1,f.runtime),/temporarily unavailable/);
 f.subscription.active=false;assert.equal(await elevenNarrationAvailable(0,f.runtime),false);
});
test('extraction retains exact narration substrings and keeps visuals out of speech',()=>{
 const prompt='Wide shot of a forest. Narrator says: “Keep going.” Camera moves toward the sun. Narrator says: “You are growing.”';
 const result=narrationFromSpans(prompt,['Keep going.','You are growing.']);
 assert.equal(result.text,'Keep going. You are growing.');
 assert.match(result.visuals,/Camera moves/);assert.doesNotMatch(result.text,/Camera|forest/);
 assert.throws(()=>narrationFromSpans('Camera pans. Caption: hello.',[]),/No off-screen narration/);
 assert.throws(()=>narrationFromSpans(prompt,['Invented words.']),/without changing words/);
 assert.throws(()=>narrationFromSpans(prompt,['You are growing.','Keep going.']),/without changing words/);
});
function alignment(source, step=.07) {
 return {characters:[...source],character_start_times_seconds:[...source].map((_,i)=>i*step),character_end_times_seconds:[...source].map((_,i)=>(i+1)*step)};
}
test('provider word alignment ignores delivery tags but rejects mismatched, missing and invalid timings',()=>{
 const text='Keep going. Keep growing.',source='[warm] '+text,duration=source.length*.07;
 const words=alignedNarrationWords(text,alignment(source),duration);
 assert.deepEqual(words.map(w=>w.text),['Keep','going','Keep','growing']);
 assert.equal(words[0].from,0);assert.equal(words[1].to,10);
 assert.throws(()=>alignedNarrationWords('Changed words.',alignment(source),duration),/does not match/);
 const broken=alignment(text);broken.character_end_times_seconds[0]=NaN;
 // The first word's last character is the timestamp boundary checked by the mapper.
 broken.character_end_times_seconds[3]=NaN;
 assert.throws(()=>alignedNarrationWords(text,broken,10),/timing is invalid/);
});
test('audio-first beats cover every approved word once with contiguous source sections',()=>{
 const text='If it does not happen as planned, keep going. Something better is ahead of you.';
 const duration=text.length*.15;
 const words=alignedNarrationWords(text,alignment(text,.15),duration);
 const beats=narrationBeats(text,words,duration);
 assert.equal(spokenTextIdentity(beats.map(b=>b.text).join(' ')),spokenTextIdentity(text));
 assert.equal(beats[0].sourceOffset,0);
 for(let i=0;i<beats.length;i++){
  assert.ok(beats[i].duration>0&&beats[i].duration<=10);
  if(i)assert.equal(beats[i].sourceOffset,beats[i-1].sourceOffset+beats[i-1].duration);
 }
 assert.ok(Math.abs(beats.reduce((sum,b)=>sum+b.duration,0)-duration)<.001);
});
test('visual-only edits reuse audio; explicit words or voice changes require replacement, and draft copies clear audio scope',()=>{
 const text='Keep going.',voice={source:'generated',name:'Callum',engine:'elevenlabs',elevenVoiceId:'callum'};
 const audio={soundId:'sound',sourceOffset:0,duration:3,text,voiceId:'callum'};
 const clip={id:'c',title:'C',description:'A forest.',technicalPrompt:`<d>${text}</d>`,duration:10,referenceIds:[],status:'draft',image:'',narratorVoice:{...voice,audio}};
 const project={id:'p',kind:'narration',title:'P',story:text,defaultNarratorVoice:voice,referenceIds:[],clips:[clip]};
 assert.equal(narrationAudioState(project,clip),'ready');
 assert.equal(narrationAudioState(project,{...clip,description:'A different forest.'}),'ready');
 assert.equal(narrationAudioState(project,{...clip,technicalPrompt:'<d>Start again.</d>'}),'changed');
 assert.equal(narrationAudioState({...project,defaultNarratorVoice:{...voice,elevenVoiceId:'other'}},clip),'changed');
 assert.equal(duplicateProjectAsDraft(project).clips[0].narratorVoice.audio,undefined);
 assert.equal(narrationAudioState({...project,defaultNarratorVoice:{source:'generated',name:'Native'}},clip),'native');
});
test('confirmed provider cost replaces the reservation ceiling without freeing unknown holds',async()=>{
 const f=memoryBudget(5000);
 await reserveElevenCredits('paid',1500,f.runtime);
 await reserveElevenCredits('unknown',1000,f.runtime);
 await settleElevenCredits('paid','spent',f.runtime,123);
 assert.equal(f.state.committed,123);
 assert.equal(f.state.held.unknown.credits,1000);
 assert.equal(await elevenNarrationAvailable(2500,f.runtime),true);
 await settleElevenCredits('paid','spent',f.runtime,123);
 assert.equal(f.state.committed,123,'settlement retry is idempotent');
});
test('clip boundaries preserve opening quotations with their following words',()=>{
 const text='Keep moving forward. “Something better is ahead.”';
 const duration=text.length*.25;
 const beats=narrationBeats(text,alignedNarrationWords(text,alignment(text,.25),duration),duration);
 assert.ok(beats.length>1);
 assert.equal(spokenTextIdentity(beats.map(beat=>beat.text).join(' ')),spokenTextIdentity(text));
 assert.ok(beats.some(beat=>beat.text.startsWith('“Something')));
});

test('Story planning labels distinguish first creation and whole-project recreation',async()=>{
 const {narrationPlanActionLabel}=await import('../src/lib/narration-workflow.ts');
 const p={kind:'narration',defaultNarratorVoice:{engine:'elevenlabs'},clips:[]};
 assert.equal(narrationPlanActionLabel(p),'Create clip plan + narration');
 assert.equal(narrationPlanActionLabel({...p,clips:[{}]}),'Recreate clip plan + narration');
});
