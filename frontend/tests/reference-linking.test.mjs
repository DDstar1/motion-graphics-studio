import test from 'node:test';
import assert from 'node:assert/strict';
import {rebindProjectReferences,referenceBindingError} from '../src/lib/reference-linking.ts';
import {matchProjectReferences,referenceHandle} from '../src/lib/reference-mentions.ts';
import {newProject,newClip} from '../src/lib/studio-model.ts';
import {clipsNeedingPrompt} from '../src/lib/clip-prompt-state.ts';
import {storyClipBlockReason} from '../src/lib/story-ready-prefix.ts';
const refs=[{id:'mina',name:'@mina',slug:'mina'},{id:'samurai',name:'@old_swordsman',slug:'old_swordsman'}];
test('late images invalidate affected clips and the same take, retaining videos and compiled slots',()=>{
 const p={...newProject('T','S'),referenceIds:['mina','samurai'],clips:[
  {...newClip(0),description:'Mina crosses the village.',technicalPrompt:'old',status:'validated',videoUrl:'original-1',videoStoragePath:'r2:videos/1'},
  {...newClip(1),description:'The old swordsman waits.',technicalPrompt:'old',referenceIds:['samurai'],continuesPrevious:true,status:'validated',videoUrl:'original-2'},
  {...newClip(2),description:'An empty hillside.',technicalPrompt:'old',continuesPrevious:false,status:'validated',videoUrl:'original-3'}]};
 const linked=rebindProjectReferences(p,refs);
 assert.equal(linked.clips[0].pendingDescription,p.clips[0].description);
 assert.deepEqual(linked.clips[0].referenceIds,[],'old Picture slots are not silently renumbered');
 assert.equal(linked.clips[0].videoUrl,'original-1');assert.equal(linked.clips[0].videoStoragePath,'r2:videos/1');
 assert.ok(linked.clips[0].continuityStale);assert.ok(linked.clips[1].continuityStale);
 assert.equal(linked.clips[2],p.clips[2],'separate take untouched');
 assert.deepEqual(clipsNeedingPrompt(linked.clips).map(c=>c.id),linked.clips.slice(0,2).map(c=>c.id));
 assert.equal(rebindProjectReferences(linked,refs),linked,'idempotent, no duplicate edit instructions');
 assert.equal(p.clips[0].status,'validated','input is immutable');
});
test('plain names and legacy at-prefixed image names bind; quoted speech remains literal',()=>{
 assert.equal(referenceHandle({name:'@mina'}),'mina');
 assert.deepEqual(matchProjectReferences('Mina sees the old swordsman.',refs,['mina','samurai']).referenceIds,['mina','samurai']);
 const brief='Mina sees a sign reading "@old_swordsman". She says "Follow @mina".';
 const p={...newProject('T','S'),referenceIds:['mina','samurai'],clips:[{...newClip(0),description:brief,technicalPrompt:'old'}]};
 assert.equal(rebindProjectReferences(p,refs).clips[0].pendingDescription,brief);
 assert.equal(referenceBindingError('A caption says "@mina".',refs,['mina'],[]),null);
 assert.equal(referenceBindingError('Mina walks.',refs,['mina'],['mina']),null);
 assert.match(referenceBindingError('Mina walks.',refs,['mina'],[]),/Update.*@mina/);
 assert.match(storyClipBlockReason({id:'c',description:'Mina walks.',technicalPrompt:'old',referenceIds:[]},['mina'],refs),/Update.*@mina/);
 assert.equal(referenceBindingError('Mina walks.',refs,[],[]),null,'unattached library images are not guessed');
});
