import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const owner='10000000-0000-4000-8000-000000000001',project='20000000-0000-4000-8000-000000000002',clip='30000000-0000-4000-8000-000000000003';
const uuid=n=>`40000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
async function fixture(){
 const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;
 create table auth.users(id uuid primary key);create table public."comfyTR_projects"(id uuid primary key);
 create table public."comfyTR_clips"(id uuid primary key,owner_id uuid,project_id uuid,video_url text);
 create table public."comfyTR_render_jobs"(id uuid primary key,clip_id uuid,status text);
 create table public."comfyTR_background_sounds"(id uuid primary key,owner_id uuid,status text);
 create table public."comfyTR_clip_video_edits"(clip_id uuid primary key,owner_id uuid,project_id uuid,revision uuid,
 source_path text,original_duration float,duration float,removed jsonb,background_sounds jsonb,subtitles jsonb,
 storage_path text,updated_at timestamptz default now());
 insert into auth.users values('${owner}');insert into public."comfyTR_projects" values('${project}');
 insert into public."comfyTR_clips" values('${clip}','${owner}','${project}','r2:videos/${owner}/${project}/input.mp4');`);
 const commit=await readFile(new URL('../../supabase/migrations/20261101044735_clip_subtitles.sql',import.meta.url),'utf8');
 await db.exec(commit.slice(commit.indexOf('create or replace function'),commit.lastIndexOf('commit;')));
 await db.exec(await readFile(new URL('../../supabase/migrations/20261103135149_processor_offload_jobs.sql',import.meta.url),'utf8'));
 return db;
}
async function job(db,n){
 const id=uuid(n),backend=uuid(n+100),source=`r2:videos/${owner}/${project}/input.mp4`;
 await db.query(`insert into public."comfyTR_processing_jobs"(id,owner_id,project_id,clip_id,kind,request_key,payload,context,backend_id)
 values($1::uuid,$2,$3,$4,'edit',$1::text,'{}',$5,$6)`,[id,owner,project,clip,JSON.stringify({revision:id,source_path:source,
 expected_revision:null,storage_path:`r2:videos/${owner}/${project}/edits/${clip}/test-${id}.mp4`,background_sounds:[],
 subtitles:{enabled:true,cues:[{start:0,end:1,text:'Synthetic.'}]}}),backend]);
 return {id,result:{key:`videos/${owner}/${project}/processing/${backend}/output.mp4`,duration:2,original_duration:3,removed:[{start:1,end:2}],bytes:100}};
}
async function finish(db,j){return(await db.query('select public."comfyTR_finish_processing"($1,$2) as status',[j.id,JSON.stringify(j.result)])).rows[0].status;}
test('processor completion commits once and a delayed edit cannot overwrite a newer revision',async()=>{
 const db=await fixture();try{const a=await job(db,1),b=await job(db,2);
 assert.equal(await finish(db,a),'completed');assert.equal(await finish(db,a),'completed');assert.equal(await finish(db,b),'stale');
 assert.equal((await db.query('select revision from public."comfyTR_clip_video_edits"')).rows[0].revision,a.id);
 }finally{await db.close();}
});
test('changed source, active render and cancellation prevent application',async()=>{
 const db=await fixture();try{
 const a=await job(db,1);await db.exec(`update public."comfyTR_clips" set video_url='changed'`);assert.equal(await finish(db,a),'stale');
 await db.query('update public."comfyTR_clips" set video_url=$1',[`r2:videos/${owner}/${project}/input.mp4`]);
 const b=await job(db,2);await db.exec(`insert into public."comfyTR_render_jobs" values('${uuid(77)}','${clip}','running')`);assert.equal(await finish(db,b),'stale');
 const c=await job(db,3);await db.query('update public."comfyTR_processing_jobs" set status=$1 where id=$2',['cancelled',c.id]);assert.equal(await finish(db,c),'cancelled');
 assert.equal((await db.query('select count(*) as n from public."comfyTR_clip_video_edits"')).rows[0].n,0);
 }finally{await db.close();}
});
test('RLS and ACLs keep payloads and completion RPC inaccessible to browser roles',async()=>{
 const db=await fixture();try{for(const role of ['anon','authenticated']){
 const grants=(await db.query(`select has_table_privilege($1,'public."comfyTR_processing_jobs"','select') as r,
 has_function_privilege($1,'public."comfyTR_finish_processing"(uuid,jsonb)','execute') as x`,[role])).rows[0];assert.equal(grants.r,false);assert.equal(grants.x,false);}
 assert.equal((await db.query(`select relrowsecurity from pg_class where relname='comfyTR_processing_jobs'`)).rows[0].relrowsecurity,true);
 }finally{await db.close();}
});
