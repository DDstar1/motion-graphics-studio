import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { z } from "zod";
import * as messages from "../src/lib/describe-upload.ts";

function load(file, deps) {
  const source = readFileSync(new URL("../src/" + file, import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  }}).outputText;
  const api = {};
  new Function("require", "exports", code)(key => deps[key] ?? {}, api);
  return api;
}

const metadata = { projectId: crypto.randomUUID(), name: "sample.mp4", width: 720, height: 1280,
  duration: 600, startSeconds: 10, fps: 30, totalFrames: 18000, bytes: 12345 };
function setup() {
  const rows = [];
  let size = 0;
  const storage = {
    r2VideoPath: key => "r2:videos/" + key,
    signedVideoUpload: async key => key,
    videoSize: async () => {
      if (size < 0) throw { $metadata: { httpStatusCode: -size } };
      return size;
    },
  };
  const query = { select: () => query, eq: () => query,
    single: async () => ({ data: rows[0] ?? { id: metadata.projectId } }),
    maybeSingle: async () => ({ data: rows[0] }) };
  const deps = {
    zod: { z }, "@/lib/describe-upload": messages, "../describe-upload.ts": messages,
    "@/lib/server/video-storage": storage, "./video-storage.ts": storage,
    "@/lib/request-origin": { requestOrigin: () => "https://example.org" },
    "@/lib/server/render-auth": { authenticatedClient: async () => ({
      client: { from: () => query }, user: { id: "owner" },
    }) },
    "@/lib/video-links": { publicVideoForClient: () => "preview" },
    "@/lib/server/tool-job-dispatch": { toolLog() {}, isToolProfileConfigured: () => true },
    "@/lib/server/admin": { adminClient: () => ({ from: table => ({ insert: async row => {
      assert.ok(["comfyTR_describe_videos", "comfyTR_video_enhance_videos"].includes(table));
      rows.push(row);
      return {};
    } }) }) },
  };
  deps["@/lib/server/describe-source"] = load("lib/server/describe-source.ts", deps);
  deps["@/lib/server/tool-video-registration"] = load("lib/server/tool-video-registration.ts", deps);
  return { enhance: load("app/api/video-enhance/videos/route.ts", deps), rows, size: n => { size = n; }, videos: load("app/api/describe/videos/route.ts", deps),
    jobs: load("app/api/describe/jobs/route.ts", deps) };
}
function request(body) {
  return new Request("https://example.org/api/describe/videos", { method: "POST",
    headers: { origin: "https://example.org" }, body: JSON.stringify(body) });
}

test("registration waits for a matching full object, and submission rechecks it", async () => {
  const { videos, jobs, size, rows } = setup();
  const { videoId, uploadUrl } = await (await videos.POST(request(metadata))).json();
  assert.equal(rows.length, 0);
  const finalize = () => videos.PATCH(request({ ...metadata, videoId }));
  for (const n of [-404, 0, metadata.bytes - 1]) {
    size(n);
    const failure = await finalize();
    assert.equal(failure.status, 409);
    assert.equal((await failure.json()).error, messages.INCOMPLETE_UPLOAD);
    assert.equal(rows.length, 0);
  }
  size(metadata.bytes);
  assert.equal((await finalize()).status, 200);
  assert.equal(rows[0].storage_path, "r2:" + uploadUrl);
  assert.equal(rows[0].start_seconds, 10);
  const check = () => videos.GET(new Request("https://example.org/api/describe/videos?videoId=" + videoId));
  assert.equal((await check()).status, 204);
  size(-404);
  assert.equal((await check()).status, 409);
  const result = await jobs.POST(request({ videoId, projectId: metadata.projectId }));
  assert.equal(result.status, 409);
  assert.equal((await result.json()).error, messages.INCOMPLETE_UPLOAD);
});

test("a storage outage blocks verification without blaming the upload", async () => {
  const { videos, size, rows } = setup();
  size(-503);
  const failure = await videos.PATCH(request({ ...metadata, videoId: crypto.randomUUID() }));
  assert.equal(failure.status, 503);
  assert.equal((await failure.json()).error, messages.CHECK_UNAVAILABLE);
  assert.equal(rows.length, 0);
});

test("description selections may span ten minutes but no more", async () => {
  const { videos } = setup();
  for (const [duration, status] of [[395, 200], [600, 200], [600.01, 400]]) {
    assert.equal((await videos.POST(request({ ...metadata, duration }))).status, status);
  }
});

test("enhancement saves the chosen offset and enforces its own five minute cap", async () => {
  const { enhance, rows, size } = setup();
  assert.equal((await enhance.POST(request(metadata))).status, 400);
  const body = { ...metadata, startSeconds: 317, duration: 300 };
  const { videoId } = await (await enhance.POST(request(body))).json();
  size(body.bytes);
  assert.equal((await enhance.PATCH(request({ ...body, videoId }))).status, 200);
  assert.equal(rows[0].start_seconds, 317);
  assert.equal(rows[0].duration, 300);
  assert.match(rows[0].storage_path, /video-enhance/);
});
