import test from 'node:test';import assert from 'node:assert/strict';import ts from 'typescript';import {readFile} from 'node:fs/promises';
test('image completions wait for remaining suggestions then enqueue one recoverable batch',async()=>{
 const state={pending:true,active:null,starts:0,drives:0,after:[]};
 const deps={
  './admin.ts':{adminClient:()=>({from:table=>{
   const q={select:()=>q,eq:()=>q,maybeSingle:async()=>({data:state.active,error:null}),then:resolve=>resolve({data:[{id:'clip',suggested_references:state.pending?[{name:'Lantern'}]:[],continuity_stale:true}],error:null})};return q;}})},
  './director-batches.ts':{BATCH_TABLE:'batches',startDirectorBatch:async()=>{state.starts++;state.active={id:'batch'};return state.active;},driveDirectorBatch:async()=>{state.drives++;}},
  'next/server':{after:fn=>state.after.push(fn)},
 };
 const raw=await readFile(new URL('../src/lib/server/planning-jobs.ts',import.meta.url),'utf8');
 const source=raw.slice(raw.indexOf('export async function scheduleAutoReferenceRevisions'),raw.indexOf('\nexport async function processPlanningJob'));
 const key='referenceBatch'+Math.random();globalThis[key]=deps;
 let code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
 code='const {adminClient}=globalThis['+JSON.stringify(key)+']["./admin.ts"];\n'+code.replace(/import\("([^"]+)"\)/g,(_,path)=>'Promise.resolve(globalThis['+JSON.stringify(key)+']['+JSON.stringify(path)+'])');
 try{
  const {scheduleAutoReferenceRevisions:queue}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
  await queue('owner','project',['c1']);assert.equal(state.starts,0);
  state.pending=false;await queue('owner','project',['c1','c2']);assert.equal(state.starts,1);assert.equal(state.drives,0);
  await queue('owner','project',['c2']);assert.equal(state.starts,1);
  await state.after[0]();assert.equal(state.drives,1);
 }finally{delete globalThis[key];}
});
