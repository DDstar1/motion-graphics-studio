import test from 'node:test';
import assert from 'node:assert/strict';
import {saveAccountProject} from '../src/lib/project-store.ts';

function client() {
 const state={values:null};
 return {state,from(){const q={select(){return q;},order(){return q;},limit(){return q;},eq(){return q;},in(){return q;},
  update(values){state.values=values;return q;},async maybeSingle(){return {data:{id:'p'},error:null};},
  then(resolve,reject){return Promise.resolve({data:[],error:null}).then(resolve,reject);}};return q;}};
}
const project={id:'p',title:'Project',story:'Story',style:'Cinematic',ratio:'9:16',referenceIds:[],clips:[],updatedAt:'2026-10-12T00:00:00Z'};
test('older open pages omit sampling settings rather than overwriting a saved project trial',async()=>{
 const db=client();await saveAccountProject(db,'owner',project,[]);
 assert.equal(Object.hasOwn(db.state.values,'sampling_preset'),false);
});
test('explicit project presets persist without changing the other project settings',async()=>{
 for(const samplingPreset of ['baseline','ref2va-16step','ref2va-turbo-8step']){
  const db=client();await saveAccountProject(db,'owner',{...project,samplingPreset},[]);
  assert.equal(db.state.values.sampling_preset,samplingPreset);assert.equal(db.state.values.ratio,'9:16');
 }
});

test('motion selection persists independently of the visual direction, and old pages preserve it',async()=>{
 const db=client();await saveAccountProject(db,'owner',{...project,style:'Animated',motionAdapter:'natural'},[]);
 assert.equal(db.state.values.motion_adapter,'natural');assert.equal(db.state.values.style,'Animated');
 const legacy=client();await saveAccountProject(legacy,'owner',project,[]);
 assert.equal(Object.hasOwn(legacy.state.values,'motion_adapter'),false);
});
