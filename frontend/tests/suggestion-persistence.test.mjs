import test from 'node:test';
import assert from 'node:assert/strict';
import {saveAccountProject,loadAccountProject} from '../src/lib/project-store.ts';

const suggestion={name:'Station',description:'An old station.'};
const project={id:'project',title:'Project',story:'Story',kind:'idea',ratio:'9:16',style:'Cinematic',image:'',referenceIds:[],updatedAt:'2026-10-31',clips:[{id:'clip',title:'Clip',description:'A quiet station.',technicalPrompt:'A quiet station.',duration:10,status:'draft',referenceIds:[],suggestedReferences:[suggestion],image:'',revision:1}]};
function fixture({holdFirstClipWrite=false,compiling=false,changeRevisionOnWrite=false,deleteDuringProjectUpdate=false}={}){
 let release,started;const gate=new Promise(resolve=>release=resolve),firstWrite=new Promise(resolve=>started=resolve);let writes=0;
 const rows={comfyTR_projects:[{id:'project',owner_id:'owner',title:'Project',story:'Story',ratio:'9:16',style:'Cinematic',updated_at:'2026-10-31'}],comfyTR_clips:[{id:'clip',project_id:'project',owner_id:'owner',revision:1,title:'Clip',description:'A quiet station.',technical_prompt:'A quiet station.',duration:10,status:'draft',suggested_references:[suggestion]}],comfyTR_director_jobs:compiling?[{clip_id:'clip',project_id:'project',status:'running'}]:[]};
 const updates=[];
 const client={storage:{from(){return{getPublicUrl:path=>({data:{publicUrl:path}})};}},from(table){let action='read',value,filters=[];
  const q={select(){return q;},eq(k,v){filters.push(row=>row[k]===v);return q;},in(k,v){filters.push(row=>v.includes(row[k]));return q;},order(){return q;},limit(){return q;},update(v){action='update';value=v;return q;},insert(v){action='insert';value=v;return q;},delete(){action='delete';return q;},upsert(){return q;},async maybeSingle(){const result=await run();return{...result,data:result.data[0]??null};},then(resolve,reject){return run().then(resolve,reject);}};
  async function run(){
   if(action==='update'&&table==='comfyTR_clips'){
    updates.push(structuredClone(value));
    if(++writes===1&&holdFirstClipWrite){started();await gate;}
    if(changeRevisionOnWrite)rows.comfyTR_clips[0].revision++;
   }
   if (action==='update' && table==='comfyTR_projects' && deleteDuringProjectUpdate) rows.comfyTR_projects=[];
   const matching=(rows[table]??[]).filter(row=>filters.every(filter=>filter(row)));
   if(action==='update')for(const row of matching)Object.assign(row,structuredClone(value));
   if(action==='insert'){rows[table]??=[];rows[table].push(...structuredClone(Array.isArray(value)?value:[value]));}
   return{data:structuredClone(matching),error:null};
  }return q;
 }};
 return{client,rows,updates,release,firstWrite};
}
test('a late status save from an older tab cannot restore deleted suggestions',async()=>{
 const f=fixture({holdFirstClipWrite:true});
 const oldSnapshot=structuredClone(project);
 const statusSnapshot={...oldSnapshot,clips:oldSnapshot.clips.map(clip=>({...clip,status:'ready'}))};
 const olderSave=saveAccountProject(f.client,'owner',statusSnapshot,[],oldSnapshot);
 await f.firstWrite;
 const removed={...project,clips:project.clips.map(clip=>({...clip,suggestedReferences:[]}))};
 await saveAccountProject(f.client,'owner',removed,[],project);
 assert.deepEqual(f.rows.comfyTR_clips[0].suggested_references,[]);
 f.release();await olderSave;
 assert.equal(Object.hasOwn(f.updates[0],'suggested_references'),false);
 assert.deepEqual(f.rows.comfyTR_clips[0].suggested_references,[]);
 const [reloaded]=await loadAccountProject(f.client,'owner','project');
 assert.deepEqual(reloaded.clips[0].suggestedReferences,[]);
});
test('an explicit suggestion deletion sends an empty array and survives reload',async()=>{
 const f=fixture();const removed={...project,clips:project.clips.map(clip=>({...clip,suggestedReferences:[]}))};
 await saveAccountProject(f.client,'owner',removed,[],project);
 assert.deepEqual(f.updates[0].suggested_references,[]);
 assert.deepEqual((await loadAccountProject(f.client,'owner','project'))[0].clips[0].suggestedReferences,[]);
});
test('a concurrent compile or lost revision match cannot acknowledge a deletion as saved',async()=>{
 const removed={...project,clips:project.clips.map(clip=>({...clip,suggestedReferences:[]}))};
 for(const options of [{compiling:true},{changeRevisionOnWrite:true}]){
  const f=fixture(options);
  await assert.rejects(saveAccountProject(f.client,'owner',removed,[],project),/reference suggestions were saving/);
  assert.deepEqual(f.rows.comfyTR_clips[0].suggested_references,[suggestion]);
 }
});

test('an older tab cannot save over a completed background plan',async()=>{
 const f=fixture();f.rows.comfyTR_planning_jobs=[{project_id:'project',owner_id:'owner',status:'completed',updated_at:'2026-11-03T08:00:00Z'}];
 await assert.rejects(saveAccountProject(f.client,'owner',{...project,updatedAt:'2026-11-03T08:01:00Z'},[],project),/finished in the background/);
 assert.equal(f.updates.length,0);
});


test('a stale autosave cannot insert a project that was deleted in another tab', async () => {
 const f=fixture();
 f.rows.comfyTR_projects=[];
 await assert.rejects(saveAccountProject(f.client,'owner',project,[],project),/project is no longer available/);
 assert.deepEqual(f.rows.comfyTR_projects,[]);
 assert.deepEqual(f.updates,[]);
});

test('if deletion wins between the project lookup and update, the save stops before writing child rows', async () => {
 const f=fixture({deleteDuringProjectUpdate:true});
 await assert.rejects(saveAccountProject(f.client,'owner',project,[],project),/project is no longer available/);
 assert.deepEqual(f.rows.comfyTR_projects,[]);
 assert.deepEqual(f.updates,[]);
});
