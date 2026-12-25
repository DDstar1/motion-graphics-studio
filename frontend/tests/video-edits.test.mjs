import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCuts, keptRanges, editedDuration } from '../src/lib/video-edits.ts';
import { editedMergePlan, mergeFingerprint } from '../src/lib/edited-merge-plan.ts';
import { duplicateProjectAsDraft, updateClip } from '../src/lib/studio-model.ts';

test('multiple cuts, overlaps and reset always use original coordinates', () => {
 const cuts=normalizeCuts([{start:8.7,end:10},{start:0,end:0.8},{start:3.2,end:4.1},{start:3.8,end:4.3}],10);
 assert.deepEqual(cuts,[{start:0,end:0.8},{start:3.2,end:4.3},{start:8.7,end:10}]);
 assert.deepEqual(keptRanges(cuts,10),[{start:0.8,end:3.2},{start:4.3,end:8.7}]);
 assert.ok(Math.abs(editedDuration(cuts,10)-6.8)<0.0001);
 assert.deepEqual(keptRanges([],10),[{start:0,end:10}]);
 for(const cut of [{start:-1,end:2},{start:2,end:1},{start:0,end:11},{start:0,end:10},{start:NaN,end:1}])
  assert.throws(()=>normalizeCuts([cut],10));
});
const clip=(id,continues=false)=>({id,status:'validated',video_url:`${id}.mp4`,continues_previous:continues});
test('story exports apply earlier clip cuts to cumulative take, ignore stale originals and keep cuts separated',()=>{
 const clips=[clip('a'),clip('b',true),clip('c')];
 const edits=[{clip_id:'a',source_path:'a.mp4',original_duration:10,removed:[{start:1,end:2}]},
  {clip_id:'b',source_path:'b.mp4',original_duration:20,removed:[{start:12,end:13}]},
  {clip_id:'c',source_path:'old.mp4',original_duration:10,removed:[{start:0,end:2}]}];
 assert.deepEqual(editedMergePlan(clips,edits),[{source:'b.mp4',removed:[{start:1,end:2},{start:12,end:13}]},{source:'c.mp4',removed:[]}]);
 const original=editedMergePlan(clips,[]);
 assert.deepEqual(mergeFingerprint(original),['b.mp4','c.mp4']);
 assert.notDeepEqual(mergeFingerprint(editedMergePlan(clips,edits)),mergeFingerprint(original));
});
test('video edits preserve original continuity and are not copied into a draft version',()=>{
 const project={id:'p',title:'Test',updatedAt:'',referenceIds:[],clips:[{id:'a',title:'A',description:'',duration:10,referenceIds:[],status:'validated',image:'',videoStoragePath:'a.mp4',videoUrl:'original',videoEdit:{sourcePath:'a.mp4'}}]};
 const updated=updateClip(project,'a',{videoEdit:{sourcePath:'a.mp4',videoUrl:'edited'}});
 assert.equal(updated.clips[0].videoUrl,'original');assert.equal(updated.clips[0].videoStoragePath,'a.mp4');
 assert.equal(updated.clips[0].continuityStale,undefined);
 assert.equal(duplicateProjectAsDraft(updated).clips[0].videoEdit,undefined);
});
test('current isolated clips keep their own cuts in the complete story export',()=>{
 const clips=[clip('a'),clip('b',true)].map(c=>({...c,video_url:`r2:videos/${c.id}.mp4`}));
 const edits=[{clip_id:'a',source_path:'r2:videos/a.mp4',original_duration:10,removed:[{start:1,end:2}]},
 {clip_id:'b',source_path:'r2:videos/b.mp4',original_duration:10,removed:[{start:3,end:4}]}];
 assert.deepEqual(editedMergePlan(clips,edits),[{source:'r2:videos/a.mp4',removed:[{start:1,end:2}]},{source:'r2:videos/b.mp4',removed:[{start:3,end:4}]}]);
});

test('partial exports include saved edits while skipping unfinished clips',()=>{
 const rows=[{...clip('a'),video_url:'r2:videos/a.mp4'},{...clip('b',true),video_url:null}];
 const edits=[{clip_id:'a',source_path:'r2:videos/a.mp4',original_duration:10,removed:[{start:1,end:2}],storage_path:'r2:videos/edited.mp4'}];
 assert.deepEqual(editedMergePlan(rows,edits),[{source:'r2:videos/a.mp4',removed:[{start:1,end:2}],editedSource:'r2:videos/edited.mp4'}]);
});

test('caption-only saved exports invalidate merge cache when their immutable edited file changes',()=>{
 const plan=[{source:'r2:videos/original.mp4',removed:[],editedSource:'r2:videos/captions-v1.mp4'}];
 assert.notDeepEqual(mergeFingerprint(plan),mergeFingerprint([{...plan[0],editedSource:'r2:videos/captions-v2.mp4'}]));
});
