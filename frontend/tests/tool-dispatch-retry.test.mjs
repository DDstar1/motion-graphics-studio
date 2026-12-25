import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

test("only rate-limited instance reads defer the initial tool submission", async () => {
  const source = await readFile(new URL("../src/lib/server/tool-job-dispatch.ts", import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  }}).outputText;
  let message = "Vast storage request failed (429)";
  const deps = {
    "./tool-direct-worker.ts": { routeToolDirectWorker: async () => { throw new Error(message); } },
    "./tool-job-log.ts": { toolLog() {} },
    "../coalesced-read.ts": { coalescedRead: fn => fn },
  };
  const api = {};
  new Function("require", "exports", "process", code)(key => deps[key] ?? {}, api,
    { env: { VAST_TOOLS_ENDPOINT_ID: "1" } });
  const payload = { job_id: "test", source_url: "source", callback_url: "callback" };
  assert.deepEqual(await api.dispatchToolJob("describe", payload), {
    success: true, request_id: "vast:booting", waiting: "provider_rate_limit",
  });
  message = "Vast storage request failed (403)";
  assert.deepEqual(await api.dispatchToolJob("describe", payload), { success: false, error: message });
});

test("queued jobs get a freshly signed callback bound to the same job", async () => {
  const source = await readFile(new URL("../src/lib/server/tool-job-advance.ts", import.meta.url), "utf8");
  const code = ts.transpileModule(source, {compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS}}).outputText;
  const sent = [];
  const deps = {
    "@/lib/server/admin": { adminClient: () => ({}) },
    "@/lib/server/tool-job-cleanup": { TOOL_BOOT_TIMEOUT_SECONDS: 600 },
    "./tool-job-updates.ts": { toolCallbackUrl: id => "fresh/" + id },
    "@/lib/server/tool-job-dispatch": {
      redispatchToolJobIfReady: async (_, payload) => { sent.push(payload); return null; },
    },
  };
  const api = {};
  new Function("require", "exports", code)(key => deps[key] ?? {}, api);
  const payload = {job_id:"current",source_url:"source",callback_url:"expired",duration_seconds:395};
  const job = {id:"current",created_at:new Date().toISOString(),kind:"describe",vast_request_id:"vast:booting",worker_metadata:{dispatch_payload:payload}};
  assert.equal(await api.advanceWaitingToolJob({...job,id:"other"}), "skipped");
  assert.equal(await api.advanceWaitingToolJob(job), "waiting");
  assert.deepEqual(sent,[{...payload,callback_url:"fresh/current"}]);
});
