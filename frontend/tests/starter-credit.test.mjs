import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {PGlite} from "@electric-sql/pglite";
import ts from "typescript";

const migration=new URL("../../supabase/migrations/20261218015627_starter_credit_for_new_users.sql",import.meta.url);
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");

test("starter grant is atomic, once per new verified account, preserves balances and is server-only",async()=>{
 const db=new PGlite();
 const query=async(sql,args=[]) => (await db.query(sql,args)).rows;
 try{
  await db.exec(`
   create role anon;create role authenticated;create role service_role bypassrls;
   create schema auth;create table auth.users(id uuid primary key);
   create table "comfyTR_wallets"(owner_id uuid primary key references auth.users(id),balance_cents bigint not null default 0 check(balance_cents>=0),reserved_cents bigint not null default 0,updated_at timestamptz default now());
   create table "comfyTR_wallet_ledger"(owner_id uuid references auth.users(id),kind text constraint "comfyTR_wallet_ledger_kind_check" check(kind in ('topup','render_reserve','render_settlement','render_refund','tool_reserve','tool_settlement','tool_refund')),available_delta_cents bigint,reserved_delta_cents bigint default 0,description text);
   grant usage on schema public to service_role;
   grant select,insert,update on "comfyTR_wallets","comfyTR_wallet_ledger" to service_role;
  `);
  await db.exec(await readFile(migration,"utf8"));
  for(let i=1;i<=7;i++) await query("insert into auth.users values($1)",[id(i)]);
  const sql='select "comfyTR_grant_starter_credit"($1,$2,$3,$4,$5) as credits';
  const grant=async(n,rate=1530,date="2026-12-17T12:00:00Z",verified="2026-12-17T12:01:00Z",anonymous=false)=>
   (await query(sql,[id(n),rate,date,verified,anonymous]))[0].credits;
  // The server role cannot read auth.users; the function remains invoker-only.
  assert.equal((await query("select has_table_privilege('service_role','auth.users','select') as allowed"))[0].allowed,false);
  await db.exec("set role service_role");
  assert.equal(Number(await grant(1)),196);
  await db.exec("reset role");
  assert.equal(Number(await grant(1,1000)),0);
  assert.equal((await query('select balance_cents from "comfyTR_wallets" where owner_id=$1',[id(1)]))[0].balance_cents,196);
  assert.equal(Number(await grant(2,1530,"2026-12-16T12:00:00Z")),0);
  assert.equal(Number(await grant(3,1530,"2026-12-17T12:00:00Z",null)),0);
  assert.equal(Number(await grant(4,1530,"2026-12-17T12:00:00Z","2026-12-17T12:01:00Z",true)),0);
  await query('insert into "comfyTR_wallets"(owner_id,balance_cents,reserved_cents) values($1,50,20)',[id(5)]);
  assert.equal(Number(await grant(5)),196);
  assert.deepEqual((await query('select balance_cents,reserved_cents from "comfyTR_wallets" where owner_id=$1',[id(5)]))[0],{balance_cents:246,reserved_cents:20});
  await assert.rejects(grant(6,0),/valid.*exchange rate/);
  // A ledger failure must roll back both the claimed grant and wallet increment.
  await db.exec('alter table "comfyTR_wallet_ledger" add constraint reject_starter check(kind<>\'starter_credit\') not valid');
  await assert.rejects(grant(6),/reject_starter/);
  assert.equal((await query('select count(*)::int as n from "comfyTR_starter_credit_grants" where owner_id=$1',[id(6)]))[0].n,0);
  assert.equal((await query('select count(*)::int as n from "comfyTR_wallets" where owner_id=$1',[id(6)]))[0].n,0);
  await db.exec('alter table "comfyTR_wallet_ledger" drop constraint reject_starter');
  assert.equal(Number(await grant(6)),196);
  await Promise.all([grant(7),grant(7),grant(7)]);
  assert.equal((await query('select count(*)::int as n from "comfyTR_wallet_ledger" where owner_id=$1 and kind=\'starter_credit\'',[id(7)]))[0].n,1);
  for(const role of ["anon","authenticated"])
   assert.equal((await query("select has_function_privilege($1,'public.\"comfyTR_grant_starter_credit\"(uuid,numeric,timestamptz,timestamptz,boolean)','execute') as allowed",[role]))[0].allowed,false);
  // Starter credit must be ordinary spendable wallet credit for the real GPU RPC.
  await db.exec(`
   create table "comfyTR_render_jobs"(id uuid primary key,owner_id uuid,project_id uuid,clip_id uuid,status text,render_profile text default 'standard',created_at timestamptz default now(),updated_at timestamptz default now(),completed_at timestamptz,worker_metadata jsonb,runtime_ms bigint,runpod_job_id text);
   create table "comfyTR_story_runs"(id uuid primary key,status text check(status in ('running','stopped','completed','failed')),project_id uuid,active_clip_id uuid,owner_id uuid);
  `);
  for(const name of ["20261213000001_shared_gpu_queue.sql","20261213000002_gpu_rentals.sql","20261216000001_gpu_rental_idle_timeout.sql","20261217162029_account_gpu_for_every_render.sql"])
   await db.exec(await readFile(new URL("../../supabase/migrations/"+name,import.meta.url),"utf8"));
  await query('insert into "comfyTR_render_jobs"(id,owner_id,status) values($1,$2,\'submitting\')',[id(20),id(1)]);
  await query('select "comfyTR_ensure_account_gpu"($1,$2,\'standard\',false,$3)',[id(1),id(20),JSON.stringify({offer:{dph_total:.5331555555555555}})]);
  assert.deepEqual((await query('select balance_cents,reserved_cents from "comfyTR_wallets" where owner_id=$1',[id(1)]))[0],{balance_cents:142,reserved_cents:54});
 }finally{await db.close();}
});

async function loadService({existing=false,user={},rateFailure=false}={}){
 const state={rateCalls:0,rpcs:[],authCalls:0};
 const db={from(){return{select(){return this},eq(){return this},async maybeSingle(){return{data:existing?{owner_id:id(1)}:null,error:null}}}},
  auth:{admin:{getUserById:async()=>{state.authCalls++;return{data:{user:{id:id(1),created_at:"2026-12-17T12:00:00Z",email_confirmed_at:"2026-12-17T12:01:00Z",is_anonymous:false,...user}},error:null}}}},
  rpc:async(name,args)=>{state.rpcs.push({name,args});return{data:196,error:null}}};
 const dependencies={"./admin.ts":{adminClient:()=>db},"./exchange-rate.ts":{liveNgnPerUsd:async()=>{state.rateCalls++;if(rateFailure)throw Error("private provider detail");return 1530}}};
 const key="starter-"+crypto.randomUUID();globalThis[key]=dependencies;
 let source=ts.transpileModule(await readFile(new URL("../src/lib/server/starter-credit.ts",import.meta.url),"utf8"),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
 source=source.replace(/import ["']server-only["'];\s*/g,"").replace(/import\s+(\{[^;]+?\})\s+from\s+["']([^"']+)["'];/g,(_m,bindings,path)=>{
  assert.ok(dependencies[path]);return `const ${bindings}=globalThis[${JSON.stringify(key)}][${JSON.stringify(path)}];`;
 });
 const service=await import("data:text/javascript;base64,"+Buffer.from(source).toString("base64"));
 return {state,service,cleanup:()=>delete globalThis[key]};
}

test("existing grants avoid rate lookups and new grants use authoritative account metadata",async()=>{
 for(const existing of [true,false]){
  const f=await loadService({existing});
  try{await f.service.ensureStarterCredit(id(1));
   assert.equal(f.state.rateCalls,existing?0:1);
   assert.equal(f.state.authCalls,existing?0:1);
   assert.equal(f.state.rpcs.length,existing?0:1);
   if(!existing)assert.deepEqual(f.state.rpcs[0].args,{owner_uuid:id(1),rate_ngn_per_usd:1530,account_created_at:"2026-12-17T12:00:00Z",account_email_confirmed_at:"2026-12-17T12:01:00Z",account_is_anonymous:false});
  }finally{f.cleanup()}
 }
});

test("old, unverified and anonymous accounts do not get credit; rate failures cannot consume eligibility",async()=>{
 for(const user of [{created_at:"2026-12-16T12:00:00Z"},{email_confirmed_at:null},{is_anonymous:true}]){
  const f=await loadService({user});try{await f.service.ensureStarterCredit(id(1));assert.equal(f.state.rateCalls,0);assert.equal(f.state.rpcs.length,0)}finally{f.cleanup()}
 }
 const f=await loadService({rateFailure:true});
 try{await assert.rejects(f.service.ensureStarterCredit(id(1)),/starter credit could not be prepared/);assert.equal(f.state.rpcs.length,0)}finally{f.cleanup()}
});
