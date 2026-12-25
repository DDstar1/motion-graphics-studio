import { PGlite } from "@electric-sql/pglite";
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("rental holds, refunds, idle release, and shared queue upgrades use the actual migration", async () => {
  const db = new PGlite();
  const id = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
  const query = async (sql, args = []) => (await db.query(sql, args)).rows;
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role;
  create schema auth; create table auth.users(id uuid primary key);
  create table "comfyTR_render_jobs"(id uuid primary key, owner_id uuid, project_id uuid, clip_id uuid,status text,render_profile text default 'standard',created_at timestamptz default now(),updated_at timestamptz default now(),completed_at timestamptz,worker_metadata jsonb,runtime_ms bigint,runpod_job_id text);
  create table "comfyTR_story_runs"(id uuid primary key,status text check(status in ('running','stopped','completed','failed')),project_id uuid,active_clip_id uuid,owner_id uuid);
  create table "comfyTR_wallets"(owner_id uuid primary key,balance_cents bigint default 0,reserved_cents bigint default 0,updated_at timestamptz);
  create table "comfyTR_wallet_ledger"(owner_id uuid,kind text,available_delta_cents bigint,reserved_delta_cents bigint,description text);`);
    for (const file of [
      "20261213000001_shared_gpu_queue.sql",
      "20261213000002_gpu_rentals.sql",
      "20261216000001_gpu_rental_idle_timeout.sql",
    ]) {
      await db.exec(
        await readFile(
          new URL("../../supabase/migrations/" + file, import.meta.url),
          "utf8",
        ),
      );
    }
    await query("insert into auth.users values($1),($2)", [id(1), id(2)]);
    await query(
      'insert into "comfyTR_wallets"(owner_id,balance_cents) values($1,49)',
      [id(1)],
    );
    const quote = async (n) =>
      query(
        `insert into "comfyTR_gpu_rentals"(id,owner_id,profile,fast,hourly_cents,choice) values($1,$2,'standard',false,50,'{}')`,
        [id(n), id(1)],
      );
    const clip = async (n) =>
      query(
        `insert into "comfyTR_render_jobs"(id,owner_id,status,runpod_job_id) values($1,$2,'queued','vast:waiting:test')`,
        [id(n), id(1)],
      );
    const attach = async (r, j, owner = 1) =>
      query('select "comfyTR_attach_rental"($1,$2,$3)', [
        id(r),
        id(owner),
        id(j),
      ]);
    const tick = async (r) =>
      (await query('select "comfyTR_tick_rental"($1) as state', [id(r)]))[0]
        .state;
    const wallet = async () =>
      (
        await query(
          'select balance_cents,reserved_cents from "comfyTR_wallets" where owner_id=$1',
          [id(1)],
        )
      )[0];
    await quote(3);
    await clip(4);
    await assert.rejects(attach(3, 4), /INSUFFICIENT_FUNDS:1/);
    assert.deepEqual(await wallet(), { balance_cents: 49, reserved_cents: 0 });
    await query('update "comfyTR_wallets" set balance_cents=100');
    await assert.rejects(attach(3, 4, 2));
    await attach(3, 4);
    await attach(3, 4);
    assert.deepEqual(await wallet(), { balance_cents: 50, reserved_cents: 50 });
    await query('select "comfyTR_confirm_gpu_allocation"($1,50)', [id(3)]);
    await clip(5);
    assert.equal(
      (await query('select * from "comfyTR_shared_gpu_turn"($1)', [id(5)]))[0]
        .admitted,
      true,
    );
    await query(
      `update "comfyTR_gpu_rentals" set instance_started_at=now()-interval '12 min',job_since=now()-interval '12 min'`,
    );
    await query(
      `update "comfyTR_render_jobs" set status='completed',completed_at=(select job_since+interval '12 min' from "comfyTR_gpu_rentals") where id=$1`,
      [id(4)],
    );
    assert.equal(await tick(3), "active");
    await tick(3);
    assert.deepEqual(await wallet(), { balance_cents: 73, reserved_cents: 17 });
    await query(
      `update "comfyTR_gpu_rentals" set idle_since=now()-interval '15 min'`,
    );
    assert.equal(await tick(3), "releasing");
    await tick(3);
    assert.deepEqual(await wallet(), { balance_cents: 81, reserved_cents: 0 });
    await query(`update "comfyTR_gpu_rentals" set status='closed'`);
    await quote(7);
    await query(
      `update "comfyTR_render_jobs" set runpod_job_id='vast:assigned:test' where id=$1`,
      [id(5)],
    );
    await assert.rejects(attach(7, 5), /Clip has started/);
    await clip(8);
    await attach(7, 8);
    await query(
      `update "comfyTR_render_jobs" set status='failed' where id=$1`,
      [id(8)],
    );
    await tick(7);
    assert.deepEqual(await wallet(), { balance_cents: 81, reserved_cents: 0 });
    await query(`update "comfyTR_gpu_rentals" set status='closed'`);
    await query(
      `update "comfyTR_render_jobs" set status='completed' where id=$1`,
      [id(5)],
    );
    await quote(9);
    await clip(10);
    // First in the free queue can still rent while its GPU is starting.
    assert.equal(
      (await query('select * from "comfyTR_shared_gpu_turn"($1)', [id(10)]))[0]
        .admitted,
      true,
    );
    await attach(9, 10);
    assert.equal(
      (await query('select * from "comfyTR_shared_gpu_turn"($1)', [id(10)]))[0]
        .admitted,
      true,
    );
    assert.deepEqual(await wallet(), { balance_cents: 81, reserved_cents: 0 });
    assert.equal(
      (
        await query(
          'select gpu_rental_id from "comfyTR_render_jobs" where id=$1',
          [id(10)],
        )
      )[0].gpu_rental_id,
      null,
    );
    // A full story can start with funds for only one clip. The second hold
    // is checked when that clip is due, and a top-up can fund the same job.
    await query(`update "comfyTR_gpu_rentals" set status='closed'`);
    await query(
      `update "comfyTR_wallets" set balance_cents=51 where owner_id=$1`,
      [id(1)],
    );
    await quote(11);
    await query(
      `insert into "comfyTR_story_runs"(id,owner_id,project_id,status,gpu_rental_id)
      values($1,$2,$3,'running',$4)`,
      [id(12), id(1), id(13), id(11)],
    );
    await clip(14);
    await clip(15);
    await query(
      `update "comfyTR_render_jobs" set project_id=$1,status='submitting' where id in ($2,$3)`,
      [id(13), id(14), id(15)],
    );
    await attach(11, 14);
    await query('select "comfyTR_confirm_gpu_allocation"($1,50)', [id(11)]);
    await query(
      `update "comfyTR_gpu_rentals" set instance_started_at=now()-interval '12 minutes',job_since=now()-interval '12 minutes' where id=$1`,
      [id(11)],
    );
    await query(
      `update "comfyTR_render_jobs" set status='completed',completed_at=(select job_since+interval '12 minutes' from "comfyTR_gpu_rentals" where id=$2) where id=$1`,
      [id(14), id(11)],
    );
    await tick(11);
    assert.equal(
      (
        await query(
          'select rental_spent_cents from "comfyTR_story_runs" where id=$1',
          [id(12)],
        )
      )[0].rental_spent_cents,
      10,
    );
    await assert.rejects(attach(11, 15), /INSUFFICIENT_FUNDS/);
    await query(
      `update "comfyTR_wallets" set balance_cents=balance_cents+20 where owner_id=$1`,
      [id(1)],
    );
    await query(
      `update "comfyTR_story_runs" set spend_limit_cents=55 where id=$1`,
      [id(12)],
    );
    await assert.rejects(attach(11, 15), /Story spending limit reached/);
    await query(
      `update "comfyTR_story_runs" set spend_limit_cents=60 where id=$1`,
      [id(12)],
    );
    await attach(11, 15);
    assert.equal((await wallet()).reserved_cents, 50);
  } finally {
    await db.close();
  }
});
