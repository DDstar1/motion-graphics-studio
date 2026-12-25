import test from 'node:test';import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';import {readFile} from 'node:fs/promises';
test('resolved images atomically require recompilation, keep videos and stale only the continuous take',async()=>{
 const db=new PGlite();const owner='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002',project='00000000-0000-4000-8000-000000000003';
 try{
  await db.exec(`create role anon;create role authenticated;create role service_role;
   create table "comfyTR_render_jobs"(owner_id uuid,project_id uuid,status text);
   create table "comfyTR_clips"(id uuid primary key default gen_random_uuid(),owner_id uuid,project_id uuid,position int,
    description text default 'Mina waits.',pending_description text,requested_change text,technical_prompt text default 'old prompt',
    reference_ids uuid[] default '{}',suggested_references jsonb default '[]',continuity_stale boolean default false,
    continues_previous boolean default true,status text default 'validated',video_url text default 'r2:videos/original.mp4');`);
  await db.exec(await readFile(new URL('../../supabase/migrations/20261218080004_resolved_references_require_prompt_update.sql',import.meta.url),'utf8'));
  for(const [pos,by,continues,suggestions] of [[0,owner,false,[{name:'Mina'},{name:'Lantern'}]],[1,owner,true,[]],[2,owner,false,[]],[3,other,true,[{name:'Mina'}]]])
   await db.query('insert into "comfyTR_clips"(position,owner_id,project_id,continues_previous,suggested_references) values($1,$2,$3,$4,$5)',[pos,by,project,continues,JSON.stringify(suggestions)]);
  const update=async(name,patch)=> (await db.query('select * from "comfyTR_update_suggested_reference"($1,$2,$3,$4)',[owner,project,name,patch&&JSON.stringify(patch)])).rows;
  const rows=async()=> (await db.query('select * from "comfyTR_clips" order by position')).rows;
  await update('Mina',{autoStatus:'generating'});assert.equal((await rows())[0].continuity_stale,false);
  assert.equal((await update('Mina',null)).length,2);
  let saved=await rows();assert.deepEqual(saved.map(c=>c.continuity_stale),[true,true,false,false]);
  assert.equal(saved[0].pending_description,'Mina waits.');assert.match(saved[0].requested_change,/Linked reference images/);
  assert.deepEqual(saved[0].reference_ids,[]);assert.equal(saved[0].technical_prompt,'old prompt');
  assert.ok(saved.every(c=>c.video_url==='r2:videos/original.mp4'));
  await update('Lantern',null);saved=await rows();assert.deepEqual(saved[0].suggested_references,[]);
  assert.equal((await update('Mina',null)).length,0);
  await db.query('insert into "comfyTR_render_jobs" values($1,$2,\'running\')',[owner,project]);
  await db.query('update "comfyTR_clips" set suggested_references=\'[{"name":"Mina"}]\' where position=0');
  await assert.rejects(update('Mina',null),/Wait for the current render/);
  assert.equal((await rows())[0].suggested_references.length,1);
  const roles=(await db.query(`select has_function_privilege('authenticated','"comfyTR_update_suggested_reference"(uuid,uuid,text,jsonb)','execute') as browser,has_function_privilege('service_role','"comfyTR_update_suggested_reference"(uuid,uuid,text,jsonb)','execute') as server`)).rows[0];
  assert.deepEqual(roles,{browser:false,server:true});
 }finally{await db.close();}
});
