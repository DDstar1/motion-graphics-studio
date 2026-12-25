import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { errorMessage } from "../src/lib/error-message.ts";

const migrations = new URL("../../supabase/migrations/", import.meta.url);

test("every project column the page saves can be updated by its signed-in owner", async () => {
  const store = await readFile(new URL("../src/lib/project-store.ts", import.meta.url), "utf8");
  const values = store.match(/const projectValues = \{([\s\S]*?)\n\s{2}\};/)[1];
  const saved = new Set([...values.matchAll(/(?:^|[{,])\s*([a-z][a-z_]*):/gm)].map(match => match[1]));
  for (const column of ["title", "default_subtitles", "merge_clip_numbers", "updated_at"])
    assert.ok(saved.has(column), `${column} was not found in projectValues`);

  const granted = new Set();
  for (const name of (await readdir(migrations)).filter(name => name.endsWith(".sql")).sort()) {
    const sql = (await readFile(new URL(name, migrations), "utf8")).replace(/--.*$/gm, "");
    for (const [, action, privileges] of sql.matchAll(/\b(grant|revoke)\s+([^;]*?)\s+on\s+(?:table\s+)?public\."comfyTR_projects"\s+(?:to|from)\s+[^;]*\bauthenticated\b/gi))
      for (const [, columns] of privileges.matchAll(/\bupdate\s*\(([^)]*)\)/gi))
        for (const column of columns.split(",").map(value => value.trim()))
          if (action.toLowerCase() === "grant") granted.add(column); else granted.delete(column);
  }
  assert.deepEqual([...saved].filter(column => !granted.has(column)), []);
});

test("the grant lets an owner turn clip numbers off, only on their own project", async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role authenticated;
      create table public."comfyTR_projects"(id int primary key, owner_id int, title text);
      insert into public."comfyTR_projects" values (1, 1, 'mine'), (2, 2, 'theirs');
      alter table public."comfyTR_projects" enable row level security;
      create policy own on public."comfyTR_projects" to authenticated using (owner_id = 1);
      grant select, update (title) on public."comfyTR_projects" to authenticated;`);
    const apply = async name => db.exec(await readFile(new URL(name, migrations), "utf8"));
    const turnOff = async () => {
      await db.exec("set role authenticated");
      try { return (await db.query(`update public."comfyTR_projects" set merge_clip_numbers = false returning id`)).rows; }
      finally { await db.exec("reset role"); }
    };
    await apply("20261214090000_project_merge_clip_numbers.sql");
    await assert.rejects(turnOff(), { code: "42501" });
    await apply("20261215110000_grant_merge_clip_numbers.sql");
    assert.deepEqual(await turnOff(), [{ id: 1 }]);
  } finally { await db.close(); }
});

test("a refused save is not reported as an expired session", t => {
  t.mock.method(console, "error", () => {});
  const message = errorMessage({ code: "42501", message: "permission denied for table comfyTR_projects" }, "x");
  assert.match(message, /could not be saved/);
  assert.doesNotMatch(message, /expired|permission denied/);
});
