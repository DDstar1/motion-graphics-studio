import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { progressView } from "../src/lib/render-progress.ts";

test("shared GPU admits one account per turn across projects and repeated polls", async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role;
      create table "comfyTR_render_jobs"(id uuid primary key,owner_id uuid,status text,
      created_at timestamptz default now(),updated_at timestamptz default now(), completed_at timestamptz,
      worker_metadata jsonb,runtime_ms bigint,runpod_job_id text);`);
    await db.exec(
      await readFile(
        new URL(
          "../../supabase/migrations/20261213000001_shared_gpu_queue.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    const id = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
    const enqueue = (job, owner) =>
      db.query(
        `insert into "comfyTR_render_jobs"(id,owner_id,status,runpod_job_id)
      values($1,$2,'queued','vast:waiting:' || $1::uuid::text)`,
        [id(job), id(owner)],
      );
    const turn = async (job) =>
      (await db.query('select * from "comfyTR_shared_gpu_turn"($1)', [id(job)]))
        .rows[0];
    await enqueue(1, 10);
    await enqueue(2, 10);
    await enqueue(3, 20);
    assert.equal((await turn(3)).jobs_ahead, 1);
    assert.equal((await turn(1)).admitted, true);
    assert.equal((await turn(1)).admitted, true);
    assert.equal((await turn(2)).jobs_ahead, 2);
    await db.query(
      `update "comfyTR_render_jobs" set status='completed', runtime_ms=180000 where id=$1`,
      [id(1)],
    );
    assert.deepEqual(await turn(2), {
      admitted: false,
      jobs_ahead: 1,
      wait_seconds: 180,
    });
    assert.equal((await turn(3)).admitted, true);
    const view = progressView(
      { stage: "handoff", queue_ahead: 1, queue_wait_seconds: 180 },
      new Date().toISOString(),
    );
    assert.equal(view.label, "1 clip generating before yours");
    assert.equal(view.queueEstimate, "In about 3mins 0s");
  } finally {
    await db.close();
  }
});

import { medianRenderSeconds, queueTiming } from "../src/lib/shared-queue-estimate.ts";

test("shared wait ignores setup, counts down active work, and handles zero runtimes", () => {
  const start = new Date(0).toISOString();
  const median = medianRenderSeconds([
    { runtime_ms: 0, progress: { started_at: start }, completed_at: new Date(720000).toISOString() },
    { runtime_ms: 0 }, { runtime_ms: 600000 }, { runtime_ms: 900000 },
  ]);
  assert.equal(median, 720);
  assert.deepEqual(queueTiming(1, median, undefined), { seconds: 720, afterSetup: true, overrun: false });
  assert.equal(queueTiming(2, median, start, 300000).seconds, 1140);
  assert.equal(queueTiming(1, median, start, 800000).seconds, null);
  const p = { stage: "handoff", updated_at: start, queue_ahead: 2, queue_wait_seconds: 1440 };
  const view = progressView(p, start, 60000);
  assert.equal(view.label, "2 clips generating before yours");
  assert.equal(view.queueEstimate, "In about 23mins 0s");
  assert.equal(progressView({...p, queue_after_setup:true}, start, 60000).queueEstimate, "About 24 min after GPU setup");
  assert.equal(progressView({...p, queue_wait_seconds:null}, start, 0).queueEstimate, "Estimating…");
  // An overrunning clip ahead keeps counting the clips behind it and never flips back.
  assert.deepEqual(queueTiming(2, median, start, 800000), { seconds: 720, afterSetup: false, overrun: true });
  assert.equal(progressView({...p, queue_ahead:1, queue_wait_seconds:null, queue_overrun:true}, start, 0).queueEstimate, "Any minute now");
  assert.equal(progressView({...p, queue_ahead:1, queue_wait_seconds:120}, start, 600000).queueEstimate, "Any minute now", "an expired countdown stays steady");
});
