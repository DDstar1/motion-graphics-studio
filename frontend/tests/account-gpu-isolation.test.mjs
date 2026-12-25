import { PGlite } from "@electric-sql/pglite";
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("account GPU admission isolates owners, reuses one rental, reserves funds and never sets shared admission", async () => {
  const db=new PGlite();
  const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
  const query=async(sql,args=[]) => (await db.query(sql,args)).rows;
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,is_anonymous boolean default false);
      create table "comfyTR_render_jobs"(id uuid primary key,owner_id uuid,project_id uuid,clip_id uuid,status text,render_profile text default 'standard',created_at timestamptz default now(),updated_at timestamptz default now(),completed_at timestamptz,worker_metadata jsonb,runtime_ms bigint,runpod_job_id text);
      create table "comfyTR_story_runs"(id uuid primary key,status text check(status in ('running','stopped','completed','failed')),project_id uuid,active_clip_id uuid,owner_id uuid);
      create table "comfyTR_wallets"(owner_id uuid primary key,balance_cents bigint default 0,reserved_cents bigint default 0,updated_at timestamptz);
      create table "comfyTR_wallet_ledger"(owner_id uuid,kind text,available_delta_cents bigint,reserved_delta_cents bigint,description text);
    `);
    for(const file of ["20261213000001_shared_gpu_queue.sql","20261213000002_gpu_rentals.sql","20261216000001_gpu_rental_idle_timeout.sql","20261217162029_account_gpu_for_every_render.sql","20261218073819_admin_gpu_wallet_exemption.sql"])
      await db.exec(await readFile(new URL("../../supabase/migrations/"+file,import.meta.url),"utf8"));
    await query('insert into auth.users(id) values($1),($2),($3)',[id(1),id(2),id(3)]);
    await query('insert into "comfyTR_wallets"(owner_id,balance_cents) values($1,500),($2,500),($3,0)',[id(1),id(2),id(3)]);
    for(const [job,owner] of [[11,1],[12,2],[13,1],[14,3]])
      await query('insert into "comfyTR_render_jobs"(id,owner_id,status,runpod_job_id) values($1,$2,\'submitting\',null)',[id(job),id(owner)]);
    const assign=async(owner,job,rate=.5331555555555555)=> (await query(
      'select "comfyTR_ensure_account_gpu"($1,$2,\'standard\',false,$3) as rental',
      [id(owner),id(job),JSON.stringify({offer:{dph_total:rate}})]))[0].rental;
    const a=await assign(1,11), b=await assign(2,12);
    assert.notEqual(a,b);
    assert.equal(await assign(1,13),a);
    assert.equal((await query('select count(*)::int as n from "comfyTR_gpu_rentals" where status=\'active\''))[0].n,2);
    const jobs=await query('select shared_admitted_at,gpu_upgrade_pending,gpu_rental_id from "comfyTR_render_jobs" where owner_id in ($1,$2)',[id(1),id(2)]);
    assert.ok(jobs.every(j=>j.gpu_rental_id && !j.shared_admitted_at && !j.gpu_upgrade_pending));
    const balances=await query('select balance_cents,reserved_cents from "comfyTR_wallets" where owner_id in ($1,$2)',[id(1),id(2)]);
    assert.ok(balances.every(w=>w.balance_cents===446 && w.reserved_cents===54));
    await assert.rejects(assign(3,14),/INSUFFICIENT_FUNDS/);
    assert.equal((await query('select count(*)::int as n from "comfyTR_gpu_rentals" where owner_id=$1',[id(3)]))[0].n,0);
    await assert.rejects(assign(2,11),/no rows/);
    await assert.rejects(assign(3,14,.71),/price limit/);
    // Converting an already-claimed legacy waiter preserves its claim.
    await query('update "comfyTR_render_jobs" set runpod_job_id=\'vast:dispatching:legacy\' where id=$1',[id(13)]);
    assert.equal(await assign(1,13),a);
    assert.equal((await query('select runpod_job_id from "comfyTR_render_jobs" where id=$1',[id(13)]))[0].runpod_job_id,'vast:dispatching:legacy');
    // A verified admin needs no credit, including through a service-role caller.
    await query("insert into auth.users(id,email,email_confirmed_at) values($1,'ABHULUIMENDESTINY@gmail.com',now())",[id(4)]);
    await query('insert into "comfyTR_render_jobs"(id,owner_id,status) values($1,$2,\'submitting\')',[id(15),id(4)]);
    await db.exec('grant all on "comfyTR_render_jobs","comfyTR_wallets","comfyTR_wallet_ledger","comfyTR_story_runs" to service_role; set role service_role;');
    const adminRental=await assign(4,15);
    await assert.rejects(query('select * from auth.users'),/permission denied/);
    await db.exec('reset role');
    assert.deepEqual((await query('select balance_cents,reserved_cents from "comfyTR_wallets" where owner_id=$1',[id(4)]))[0],{balance_cents:0,reserved_cents:0});
    await query('select "comfyTR_confirm_gpu_allocation"($1,53)',[adminRental]);
    await query('update "comfyTR_render_jobs" set status=\'completed\',completed_at=now() where id=$1',[id(15)]);
    assert.equal((await query('select "comfyTR_tick_rental"($1) as state',[adminRental]))[0].state,'active');
    assert.equal((await query('select rental_charge_cents from "comfyTR_render_jobs" where id=$1',[id(15)]))[0].rental_charge_cents,0);
    await query('update "comfyTR_gpu_rentals" set idle_since=now()-interval \'11 minutes\' where id=$1',[adminRental]);
    assert.equal((await query('select "comfyTR_tick_rental"($1) as state',[adminRental]))[0].state,'releasing');
    // An old real hold is refunded once, without inventing credit or reservations.
    await query("update auth.users set email='abhuluimendestiny@gmail.com',email_confirmed_at=now() where id=$1",[id(1)]);
    await query('update "comfyTR_render_jobs" set status=\'completed\',completed_at=now() where id=$1',[id(11)]);
    await query('select "comfyTR_tick_rental"($1)',[a]);
    await query('select "comfyTR_tick_rental"($1)',[a]);
    assert.deepEqual((await query('select balance_cents,reserved_cents from "comfyTR_wallets" where owner_id=$1',[id(1)]))[0],{balance_cents:500,reserved_cents:0});
    // Email text alone is insufficient: unverified and anonymous identities still pay.
    await query("update auth.users set email='abhuluimendestiny@gmail.com' where id=$1",[id(3)]);
    await assert.rejects(assign(3,14),/INSUFFICIENT_FUNDS/);
    await query('update auth.users set email_confirmed_at=now(),is_anonymous=true where id=$1',[id(3)]);
    await assert.rejects(assign(3,14),/INSUFFICIENT_FUNDS/);
    assert.equal((await query("select has_function_privilege('authenticated','\"comfyTR_attach_rental\"(uuid,uuid,uuid,boolean)','execute') as allowed"))[0].allowed,false);
  } finally {await db.close();}
});
