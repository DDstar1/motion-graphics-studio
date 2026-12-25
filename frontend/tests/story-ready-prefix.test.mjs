import test from 'node:test';import assert from 'node:assert/strict';import {storyReadyPrefix} from '../src/lib/story-ready-prefix.ts';
const clips=Array.from({length:8},(_,i)=>({id:String(i),technicalPrompt:'valid',referenceIds:['ref']}));
test('ready prefix stops at first issue and keeps earlier clips runnable',()=>{for(const patch of [{technicalPrompt:''},{pendingDescription:'edited'},{requestedChange:'change'},{continuityStale:true},{suggestedReferences:[{}]},{referenceIds:['missing']}]){const rows=clips.map((c,i)=>i===5?{...c,...patch}:c);assert.equal(storyReadyPrefix(rows,['ref']).length,5);}});
test('first issue yields no clips; completed videos or previous render failures do not block ready prompts',()=>{assert.equal(storyReadyPrefix([{id:'x',technicalPrompt:''},...clips]).length,0);assert.equal(storyReadyPrefix(clips.map(c=>({...c,status:'validated',renderError:'old failure'})),['ref']).length,8);});

test('missing project references identify the real blocker',async()=>{
 const {storyClipBlockReason}=await import('../src/lib/story-ready-prefix.ts');
 assert.match(storyClipBlockReason({id:'clip',technicalPrompt:'valid',referenceIds:['missing']},[]),/Reference images.*missing/);
 assert.equal(storyClipBlockReason({id:'clip',technicalPrompt:'valid',referenceIds:['available']},['available']),null);
});

test('unknown mentions stop a full-story selection while quoted captions remain eligible',()=>{
 const references=[{id:'ref',name:'Lead',slug:'lead'}];
 const rows=[{...clips[0],description:'@lead walks.'},{...clips[1],description:'@Missing enters.'}];
 assert.equal(storyReadyPrefix(rows,['ref'],references).length,1);
 rows[1].description='A caption reads "@Missing".';
 assert.equal(storyReadyPrefix(rows,['ref'],references).length,2);
});
