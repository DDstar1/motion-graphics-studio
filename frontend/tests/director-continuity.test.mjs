import test from 'node:test';import assert from 'node:assert/strict';
import {directorContinuityBlock,directorContinuityPredecessor} from '../src/lib/director-continuity.ts';
const clips=[{id:'a',title:'First',technicalPrompt:'valid',continuesPrevious:false},{id:'b',title:'Second',technicalPrompt:'valid',continuesPrevious:true},{id:'c',title:'Third',technicalPrompt:'valid',continuesPrevious:true}];
test('pending or missing predecessor context blocks later compilation in order',()=>{for(const patch of [{technicalPrompt:''},{pendingDescription:'new'},{requestedChange:'new'},{continuityStale:true}]){const items=clips.map((c,i)=>i===0?{...c,...patch}:c);assert.match(directorContinuityBlock(items,'c'),/Clip 1/);assert.equal(directorContinuityBlock(items,'a'),null);}});
test('independent takes and render failures do not block compilation',()=>{const items=clips.map((c,i)=>i===0?{...c,continuityStale:true}:i===1?{...c,continuesPrevious:false}:c);assert.equal(directorContinuityBlock(items,'c'),null);assert.equal(directorContinuityBlock(clips.map(c=>({...c,renderError:'failed'})),'c'),null);});
test('the recovery action identifies the first blocking clip in this take',()=>{
 const items=clips.map((c,i)=>i<2?{...c,pendingDescription:'Pending edit'}:c);
 assert.equal(directorContinuityPredecessor(items,'c'),0);
 assert.equal(directorContinuityPredecessor(items,'a'),null);
 assert.equal(directorContinuityPredecessor(items.map(c=>c.id==='c'?{...c,continuesPrevious:false}:c),'c'),null);
});
