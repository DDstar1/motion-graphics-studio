import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const owner = "10000000-0000-4000-8000-000000000001", project = "20000000-0000-4000-8000-000000000002";
const id = (n) => `30000000-0000-4000-8000-00000000000${n}`;
const migration = (name) => readFile(new URL(`../../supabase/migrations/${name}`, import.meta.url), "utf8");

async function fixture(run) {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth;
      create function auth.uid() returns uuid language sql as $$select '${owner}'::uuid$$;
      create function auth.role() returns text language sql as $$select 'service_role'$$;
      create table public."comfyTR_clips"(id uuid primary key, project_id uuid, owner_id uuid, position integer, status text, video_url text, revision integer default 1, continues_previous boolean, updated_at timestamptz);
      create table public."comfyTR_render_jobs"(id uuid primary key, project_id uuid, clip_id uuid, owner_id uuid, status text, runpod_job_id text, reservation_cents bigint default 0, charged_cents bigint, runtime_ms bigint, completed_at timestamptz, updated_at timestamptz, error_message text);
      create table public."comfyTR_clip_video_assets"(id uuid primary key default gen_random_uuid(), project_id uuid, clip_id uuid, render_job_id uuid, owner_id uuid, storage_path text, filename text, mime_type text, byte_size bigint, state text default 'active', archived_at timestamptz);`);
    // 0-2 are one scene; 3 starts the next one.
    for (const [n, continues] of [[0, false], [1, true], [2, true], [3, false]]) {
      await db.query(`insert into public."comfyTR_clips" values($1,$2,$3,$4,'validated',$5,1,$6)`, [id(n), project, owner, n, `r2:videos/old-${n}`, continues]);
      await db.query(`insert into public."comfyTR_clip_video_assets"(project_id,clip_id,owner_id,storage_path) values($1,$2,$3,$4)`, [project, id(n), owner, `r2:videos/old-${n}`]);
    }
    await db.exec(await migration("20261007134232_prepare_continuity_change_regeneration.sql"));
    await db.exec(await migration("20261215090000_keep_video_until_replaced.sql"));
    const clips = async () => (await db.query(`select status, video_url, revision from public."comfyTR_clips" order by position`)).rows;
    const assets = async () => (await db.query(`select storage_path, state from public."comfyTR_clip_video_assets" order by storage_path`)).rows;
    const prepare = async (n, continues = null) => (await db.query(`select * from public."comfyTR_prepare_chain_regeneration"($1,$2,$3)`, [project, id(n), continues])).rows[0];
    await run({ db, clips, assets, prepare });
  } finally { await db.close(); }
}

test("making a new version keeps every video and only resets the clip and its continuations", () => fixture(async ({ clips, assets, prepare }) => {
  const result = await prepare(1);
  assert.deepEqual(result.reset_clip_ids, [id(1), id(2)]);
  assert.deepEqual(result.storage_paths, [], "nothing is handed back for deletion");
  assert.equal(result.retain_segments, 1);
  assert.deepEqual(await clips(), [
    { status: "validated", video_url: "r2:videos/old-0", revision: 1 },
    { status: "draft", video_url: "r2:videos/old-1", revision: 2 },
    { status: "draft", video_url: "r2:videos/old-2", revision: 2 },
    { status: "validated", video_url: "r2:videos/old-3", revision: 1 },
  ]);
  assert.ok((await assets()).every((asset) => asset.state === "active"));
}));

test("a failed render leaves the old video; a finished one replaces only that clip", () => fixture(async ({ db, clips, assets, prepare }) => {
  const source = await migration("20260925000001_comfyTR_vast_render_callbacks.sql");
  const start = source.search(/create (?:or replace )?function public\."comfyTR_complete_vast_render"/i);
  await db.exec(source.slice(start, source.indexOf("$$;", start) + 3));
  await prepare(1);
  const job = "40000000-0000-4000-8000-000000000001", path = `r2:videos/${owner}/${project}/${id(1)}/new.mp4`;
  await db.query(`insert into public."comfyTR_render_jobs"(id,project_id,clip_id,owner_id,status,runpod_job_id) values($1,$2,$3,$4,'running','vast:1')`, [job, project, id(1), owner]);
  await assert.rejects(prepare(1), /ACTIVE_RENDER/);
  await db.query(`update public."comfyTR_render_jobs" set status='failed'`);
  assert.equal((await clips())[1].video_url, "r2:videos/old-1");
  await db.query(`update public."comfyTR_render_jobs" set status='running'`);
  await db.query(`select public."comfyTR_complete_vast_render"($1,$2,'new.mp4',100,1000,0)`, [job, path]);
  assert.deepEqual((await clips()).map((clip) => [clip.status, clip.video_url]), [
    ["validated", "r2:videos/old-0"], ["validated", path], ["draft", "r2:videos/old-2"], ["validated", "r2:videos/old-3"]]);
  assert.equal((await assets()).find((asset) => asset.storage_path === "r2:videos/old-1").state, "archived");
}));

test("starting a new scene resets from that clip without removing videos", () => fixture(async ({ clips, prepare }) => {
  const result = await prepare(2, false);
  assert.deepEqual(result.reset_clip_ids, [id(2)]);
  assert.equal(result.retain_segments, 0);
  assert.ok((await clips()).every((clip) => clip.video_url));
}));
