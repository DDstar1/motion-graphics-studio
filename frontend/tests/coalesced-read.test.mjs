import assert from "node:assert/strict";
import test from "node:test";
import { coalescedRead } from "../src/lib/coalesced-read.ts";

test("concurrent callers share one request", async () => {
  let calls = 0, release;
  const read = coalescedRead(() => { calls++; return new Promise((r) => { release = r; }); }, 4000);
  const pending = [read(), read(), read()];
  release("list");
  assert.deepEqual(await Promise.all(pending), ["list", "list", "list"]);
  assert.equal(calls, 1);
});

test("a result is reused within the ttl and refreshed after it", async () => {
  let calls = 0, clock = 0;
  const read = coalescedRead(async () => ++calls, 4000, () => clock);
  assert.equal(await read(), 1);
  clock = 3999;
  assert.equal(await read(), 1);
  clock = 4000;
  assert.equal(await read(), 2);
});

test("a failed read is not cached and the next caller retries", async () => {
  let calls = 0;
  const read = coalescedRead(async () => { if (++calls === 1) throw new Error("429"); return "ok"; }, 4000);
  await assert.rejects(read(), /429/);
  assert.equal(await read(), "ok");
  assert.equal(calls, 2);
});

test("a ttl of zero disables sharing", async () => {
  let calls = 0;
  const read = coalescedRead(async () => ++calls, 0);
  assert.deepEqual([await read(), await read()], [1, 2]);
});
