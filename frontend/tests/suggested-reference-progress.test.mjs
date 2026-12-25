import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { directorInputSchema, directorOutputSchema } from "../src/lib/director-contract.ts";
import { suggestionProgress } from "../src/lib/reference-suggestions.ts";

const suggestion = { name: "kunle", description: "A tall man.", category: "Character" };
// Every field ClipWeave adds to a saved suggestion. Add new ones here.
const tracked = { ...suggestion, autoStatus: "generating", autoError: "Try again.", autoStartedAt: "2026-12-15T10:00:00.000Z" };

test("image progress on any clip does not stop a prompt update or reach the Director", () => {
  const clip = (id, suggestedReferences) => ({ id, title: id, description: "A scene.", duration: 10, referenceIds: [], status: "draft", suggestedReferences });
  const input = directorInputSchema.parse({ action: "revise", clipId: "a", references: [], project: { id: "p", title: "T", story: "S",
    style: "Cinematic", ratio: "16:9", referenceIds: [], clips: [clip("a", []), clip("b", [tracked])] } });
  assert.deepEqual(input.project.clips[1].suggestedReferences, [suggestion]);
  const output = { title: "T", description: "D", duration: 10, referenceIds: [], suggestedReferences: [tracked], mode: "T2VA", technicalPrompt: "P", endState: "E", continuesPrevious: false };
  assert.equal(directorOutputSchema.safeParse({ clips: [output] }).success, false, "the model's own answer stays strict");
});

test("an interrupted image stops showing as in progress", () => {
  const now = Date.parse("2026-12-15T10:01:00Z");
  assert.equal(suggestionProgress(tracked, now), "working");
  assert.equal(suggestionProgress(tracked, now + 10 * 60_000), "failed");
  assert.equal(suggestionProgress({ ...suggestion, autoStatus: "generating" }, now), "failed", "labels saved before start times existed");
  assert.equal(suggestionProgress({ ...suggestion, autoStatus: "pending" }, now), "working");
  assert.equal(suggestionProgress(suggestion, now), undefined);
});

test("one suggestion is changed or removed without touching the others", async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role;
      create table public."comfyTR_clips"(id uuid primary key default gen_random_uuid(), position int, project_id uuid, owner_id uuid, suggested_references jsonb not null default '[]');`);
    await db.exec(await readFile(new URL("../../supabase/migrations/20261215130000_atomic_suggested_reference_update.sql", import.meta.url), "utf8"));
    const owner = "10000000-0000-4000-8000-000000000001", other = "10000000-0000-4000-8000-000000000009", project = "20000000-0000-4000-8000-000000000002";
    const ada = { name: "ada", description: "A woman." };
    for (const [position, by, list] of [[0, owner, [ada, suggestion]], [1, owner, [ada]], [2, owner, []], [3, other, [suggestion]]])
      await db.query(`insert into public."comfyTR_clips"(position,project_id,owner_id,suggested_references) values($1,$2,$3,$4)`, [position, project, by, JSON.stringify(list)]);
    const update = async (name, patch) => (await db.query(`select * from public."comfyTR_update_suggested_reference"($1,$2,$3,$4)`, [owner, project, name, patch && JSON.stringify(patch)])).rows.length;
    const lists = async () => (await db.query(`select suggested_references list from public."comfyTR_clips" order by position`)).rows.map(row => row.list);

    assert.equal(await update("kunle", { autoStatus: "generating", autoStartedAt: "now" }), 1);
    assert.equal(await update("kunle", { autoStatus: "failed", autoError: "Try again." }), 1);
    assert.deepEqual((await lists())[0], [ada, { ...suggestion, autoStatus: "failed", autoError: "Try again." }], "old progress is replaced and order kept");
    assert.equal(await update("ada", null), 2);
    assert.deepEqual((await lists())[0].map(item => item.name), ["kunle"]);
    assert.equal(await update("kunle", null), 1);
    assert.deepEqual(await lists(), [[], [], [], [suggestion]], "another owner's clip is untouched");
    assert.equal(await update("missing", null), 0);
    const allowed = await db.query(`select has_function_privilege('authenticated', oid, 'execute') customer, has_function_privilege('service_role', oid, 'execute') server from pg_proc where proname='comfyTR_update_suggested_reference'`);
    assert.deepEqual(allowed.rows, [{ customer: false, server: true }]);
  } finally { await db.close(); }
});
