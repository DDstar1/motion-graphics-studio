import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const owner = '10000000-0000-4000-8000-000000000001';
const project = '20000000-0000-4000-8000-000000000002';
const clip = '30000000-0000-4000-8000-000000000003';
const job = '40000000-0000-4000-8000-000000000004';
const attempt = '50000000-0000-4000-8000-000000000005';
const stale = '60000000-0000-4000-8000-000000000006';
const path = `r2:videos/${owner}/${project}/${clip}/synthetic.mp4`;
const schema = `
  create role anon; create role authenticated; create role service_role bypassrls;
  create schema auth;
  create function auth.role() returns text language sql stable as
    $$ select current_setting('request.jwt.claim.role', true) $$;
  grant usage on schema auth, public to anon, authenticated, service_role;
  grant execute on function auth.role() to anon, authenticated, service_role;
  create table public."comfyTR_render_jobs" (
    id uuid primary key, owner_id uuid not null, project_id uuid not null, clip_id uuid not null,
    status text not null, runpod_job_id text, worker_metadata jsonb, render_profile text default 'standard',
    reservation_cents bigint default 0, charged_cents bigint, runtime_ms bigint, error_message text,
    created_at timestamptz default now(), updated_at timestamptz default now(), completed_at timestamptz,
    heartbeat_at timestamptz, progress jsonb
  );
  alter table public."comfyTR_render_jobs" enable row level security;
  create table public."comfyTR_clips" (
    id uuid primary key, owner_id uuid not null, project_id uuid not null,
    status text, video_url text, updated_at timestamptz default now()
  );
  create table public."comfyTR_clip_video_assets" (
    project_id uuid, clip_id uuid, render_job_id uuid, owner_id uuid, storage_path text,
    filename text, mime_type text, byte_size bigint, state text default 'active', archived_at timestamptz
  );
  create table public."comfyTR_wallets" (
    owner_id uuid primary key, balance_cents bigint not null check (balance_cents>=0),
    reserved_cents bigint not null check (reserved_cents>=0), updated_at timestamptz default now()
  );
  create table public."comfyTR_wallet_ledger" (
    owner_id uuid, kind text, available_delta_cents bigint, reserved_delta_cents bigint,
    render_job_id uuid, description text, unique(render_job_id,kind)
  );
  grant select,insert,update,delete on all tables in schema public to service_role;
`;

async function fixture(run, { legacy = false } = {}) {
  const db = new PGlite();
  try {
    await db.exec(schema);
    // Exercise the actual original billing/publication functions, not substitutes.
    // The later admin-report function in this migration needs unrelated tables.
    const original = await readFile(new URL('../../supabase/migrations/20260925000001_comfyTR_vast_render_callbacks.sql', import.meta.url), 'utf8');
    const begin = original.indexOf('create or replace function public."comfyTR_complete_vast_render"');
    const end = original.indexOf('create or replace function public."comfyTR_admin_records"');
    assert.ok(begin >= 0 && end > begin);
    await db.exec(original.slice(begin, end));
    await db.exec(await readFile(new URL('../../supabase/migrations/20261102195940_vast_worker_recovery_attempt_fencing.sql', import.meta.url), 'utf8'));
    await db.query("select set_config('request.jwt.claim.role','service_role',false)");
    await db.query('insert into public."comfyTR_wallets"(owner_id,balance_cents,reserved_cents) values($1,100,50)', [owner]);
    await db.query('insert into public."comfyTR_clips"(id,owner_id,project_id,status) values($1,$2,$3,\'draft\')', [clip, owner, project]);
    await db.query(`insert into public."comfyTR_render_jobs"
      (id,owner_id,project_id,clip_id,status,runpod_job_id,reservation_cents,attempt_id,worker_metadata)
      values ($1,$2,$3,$4,'running',$5,50,$6,$7)`, [job, owner, project, clip, `vast:direct:${job}`, legacy ? null : attempt,
      JSON.stringify({ vast_worker: { instance_id: 123, machine_id: 456 }, worker_profile: 'standard', vast_delivery_path: path,
        failure_evidence: { reason: 'stage_stalled' } })]);
    const row = async (table = 'comfyTR_render_jobs') => (await db.query(`select * from public."${table}"`)).rows[0];
    const count = async table => Number((await db.query(`select count(*) as n from public."${table}"`)).rows[0].n);
    const progress = (expected = attempt, stage = 'loading', step = null, total = null, heartbeat = false) =>
      db.query('select public."comfyTR_record_vast_attempt_progress"($1,$2,$3,$4,$5,$6) as outcome', [job, expected, stage, step, total, heartbeat]);
    const complete = (expected = attempt, output = path, subtitles = { status: 'ready', words: [] }) =>
      db.query('select public."comfyTR_complete_vast_attempt"($1,$2,$3,$4,$5,$6,$7,$8)', [job, expected, output, 'synthetic.mp4', 100, 1000, 20, subtitles]);
    const fail = (expected = attempt) => db.query('select public."comfyTR_fail_vast_attempt"($1,$2,$3)', [job, expected, 'Synthetic stalled attempt']);
    await run({ db, row, count, progress, complete, fail });
  } finally { await db.close(); }
}

test('actual SQL atomically fails/refunds and quarantines the exact worker, including rollback and duplicate failure', async () => {
  await fixture(async ({ db, row, count, fail }) => {
    await assert.rejects(db.transaction(async tx => {
      await tx.query('select public."comfyTR_fail_vast_attempt"($1,$2,$3)', [job, attempt, 'Rollback fixture']);
      assert.equal((await tx.query('select status from public."comfyTR_vast_worker_recovery"')).rows[0].status, 'quarantined');
      throw new Error('rollback fixture');
    }), /rollback fixture/);
    assert.equal((await row()).status, 'running');
    assert.equal(await count('comfyTR_vast_worker_recovery'), 0);
    assert.equal(await count('comfyTR_wallet_ledger'), 0);
    assert.equal(Number((await row('comfyTR_wallets')).reserved_cents), 50);
    await fail(); await fail();
    const recovery = await row('comfyTR_vast_worker_recovery');
    assert.equal(Number(recovery.instance_id), 123);
    assert.equal(recovery.job_id, job); assert.equal(recovery.attempt_id, attempt);
    assert.equal(recovery.status, 'quarantined'); assert.equal(recovery.reason, 'stage_stalled');
    assert.equal((await row()).status, 'failed');
    const wallet = await row('comfyTR_wallets');
    assert.equal(Number(wallet.balance_cents), 150); assert.equal(Number(wallet.reserved_cents), 0);
    assert.equal(await count('comfyTR_wallet_ledger'), 1);
    await assert.rejects(db.query('update public."comfyTR_vast_worker_recovery" set status=\'invalid\''));
  });
});

test('actual SQL rejects stale and downgraded attempts before progress, subtitles, publication or billing', async () => {
  await fixture(async ({ row, count, progress, complete, fail }) => {
    const before = await row();
    for (const expected of [stale, null]) {
      await assert.rejects(progress(expected), /STALE_RENDER_ATTEMPT/);
      await assert.rejects(complete(expected), /STALE_RENDER_ATTEMPT/);
      await assert.rejects(fail(expected), /STALE_RENDER_ATTEMPT/);
    }
    await assert.rejects(complete(attempt, path + '.replaced'), /STALE_RENDER_DELIVERY/);
    assert.deepEqual(await row(), before);
    assert.equal(await count('comfyTR_clip_video_assets'), 0);
    assert.equal(await count('comfyTR_wallet_ledger'), 0);
    assert.equal(await count('comfyTR_vast_worker_recovery'), 0);
  });
});

test('a recovered worker receiving a later failed attempt gets a fresh quarantine intent', async () => {
  await fixture(async ({ db, row, fail }) => {
    await fail();
    await db.query(`update public."comfyTR_vast_worker_recovery" set status='recovered',
      lease_token=$1,lease_until=now()+interval '1 hour',removal_attempts=2,
      first_unhealthy_at=now(),unhealthy_checks=3,unknown_active_seen=true,last_authenticated_at=now()`, [attempt]);
    const nextJob = '70000000-0000-4000-8000-000000000007';
    await db.query(`insert into public."comfyTR_render_jobs"
      (id,owner_id,project_id,clip_id,status,runpod_job_id,reservation_cents,attempt_id,worker_metadata)
      values ($1,$2,$3,$4,'running',$5,0,$6,$7)`, [nextJob, owner, project, clip, `vast:direct:${nextJob}`, stale,
      JSON.stringify({ vast_worker: { instance_id: 123, machine_id: 456 } })]);
    await db.query('select public."comfyTR_fail_vast_attempt"($1,$2,$3)', [nextJob, stale, 'Later attempt failed']);
    const recovery = await row('comfyTR_vast_worker_recovery');
    assert.equal(recovery.status,'quarantined');
    assert.equal(recovery.job_id,nextJob); assert.equal(recovery.attempt_id,stale);
    assert.equal(recovery.lease_token,null); assert.equal(recovery.first_unhealthy_at,null);
    assert.equal(recovery.removal_attempts,0); assert.equal(recovery.unhealthy_checks,0);
    assert.equal(recovery.unknown_active_seen,false); assert.equal(recovery.last_authenticated_at,null);
  });
});

test('actual SQL completion settles and publishes once and terminal failure cannot undo it', async () => {
  await fixture(async ({ row, count, complete, fail, progress }) => {
    await complete(); await complete(); await fail();
    assert.equal((await row()).status, 'completed');
    assert.equal(Number((await row()).charged_cents), 20);
    assert.equal((await row()).worker_metadata.subtitles.status, 'ready');
    assert.equal(await count('comfyTR_clip_video_assets'), 1);
    assert.equal(await count('comfyTR_wallet_ledger'), 1);
    assert.equal(await count('comfyTR_vast_worker_recovery'), 0);
    const wallet = await row('comfyTR_wallets');
    assert.equal(Number(wallet.balance_cents), 130); assert.equal(Number(wallet.reserved_cents), 0);
    assert.equal((await progress()).rows[0].outcome.status, 'completed');
  });
});

test('a failed original ownership check rolls back subtitle metadata and billing in the attempt wrapper', async () => {
  await fixture(async ({ db, row, count, complete }) => {
    const before = await row();
    await db.query('update public."comfyTR_clips" set owner_id=$1 where id=$2', [stale, clip]);
    await assert.rejects(complete(), /Render clip not found/);
    assert.deepEqual(await row(), before);
    assert.equal(await count('comfyTR_clip_video_assets'), 0);
    assert.equal(await count('comfyTR_wallet_ledger'), 0);
    assert.equal(Number((await row('comfyTR_wallets')).reserved_cents), 50);
  });
});

test('actual SQL ignores repeated loading and sampling observations while heartbeat stays independent', async () => {
  await fixture(async ({ row, progress }) => {
    assert.equal((await progress()).rows[0].outcome.status, 'recorded');
    const first = await row();
    assert.equal((await progress()).rows[0].outcome.status, 'ignored');
    assert.equal((await progress(attempt, 'loading', null, null, true)).rows[0].outcome.status, 'heartbeat_recorded');
    const repeated = await row();
    assert.equal(repeated.progress.updated_at, first.progress.updated_at);
    assert.deepEqual(repeated.updated_at, first.updated_at);
    assert.ok(repeated.heartbeat_at);
    assert.equal((await progress(attempt, 'sampling', 0, 8)).rows[0].outcome.status, 'recorded');
    const sampling = await row();
    assert.equal((await progress(attempt, 'sampling', 0, 8)).rows[0].outcome.status, 'ignored');
    assert.equal((await row()).progress.updated_at, sampling.progress.updated_at);
    assert.equal((await progress(attempt, 'loading')).rows[0].outcome.status, 'ignored');
    assert.equal((await progress(attempt, 'sampling', 1, 8)).rows[0].outcome.status, 'recorded');
    assert.equal((await row()).progress.step, 1);
  });
});

test('actual SQL legacy NULL attempts remain supported while fenced callbacks cannot claim legacy jobs', async () => {
  await fixture(async ({ row, count, complete, progress }) => {
    await assert.rejects(progress(attempt), /STALE_RENDER_ATTEMPT/);
    assert.equal((await progress(null)).rows[0].outcome.status, 'recorded');
    await complete(null);
    assert.equal((await row()).status, 'completed');
    assert.equal(await count('comfyTR_wallet_ledger'), 1);
  }, { legacy: true });
});

test('recovery RLS and function grants exclude ordinary roles, and service JWT is checked inside wrappers', async () => {
  await fixture(async ({ db, progress }) => {
    assert.equal((await db.query("select relrowsecurity from pg_class where oid='public.\"comfyTR_vast_worker_recovery\"'::regclass")).rows[0].relrowsecurity, true);
    for (const role of ['anon', 'authenticated']) {
      assert.equal((await db.query("select has_table_privilege($1,'public.\"comfyTR_vast_worker_recovery\"','select') as allowed", [role])).rows[0].allowed, false);
      for (const signature of [
        'public."comfyTR_complete_vast_attempt"(uuid,uuid,text,text,bigint,bigint,bigint,jsonb)',
        'public."comfyTR_fail_vast_attempt"(uuid,uuid,text)',
        'public."comfyTR_record_vast_attempt_progress"(uuid,uuid,text,integer,integer,boolean)',
      ]) assert.equal((await db.query('select has_function_privilege($1,$2,\'execute\') as allowed', [role, signature])).rows[0].allowed, false);
    }
    assert.equal((await db.query("select has_table_privilege('service_role','public.\"comfyTR_vast_worker_recovery\"','select,insert,update,delete') as allowed")).rows[0].allowed, true);
    await db.query("select set_config('request.jwt.claim.role','authenticated',false)");
    await assert.rejects(progress(), /SERVICE_ROLE_REQUIRED/);
    await db.exec('set role authenticated');
    await assert.rejects(db.query('select * from public."comfyTR_vast_worker_recovery"'), /permission denied/);
    await assert.rejects(progress(), /permission denied/);
    await db.exec('reset role');
  });
});
