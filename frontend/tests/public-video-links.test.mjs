import test from "node:test";
import assert from "node:assert/strict";
import { publicR2VideoUrl, publicVideoForClient } from "../src/lib/video-links.ts";

test("public R2 video playback needs no authentication or network calls", () => {
  const previous = process.env.NEXT_PUBLIC_VIDEO_R2_PUBLIC_URL;
  process.env.NEXT_PUBLIC_VIDEO_R2_PUBLIC_URL = "https://media.example.com";
  try {
    const client = new Proxy({}, { get() { throw new Error("Unexpected client access"); } });
    assert.equal(publicVideoForClient(client, "r2:videos/user/clip/first frame#.mp4"),
      "https://media.example.com/videos/user/clip/first%20frame%23.mp4");
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_VIDEO_R2_PUBLIC_URL;
    else process.env.NEXT_PUBLIC_VIDEO_R2_PUBLIC_URL = previous;
  }
});

test("video resolver cannot resolve private media or traversal keys", () => {
  for (const path of ["r2:dispatch/job.json", "r2:references/face.png", "r2:videos/../dispatch/job.json", "r2:videos//file.mp4"])
    assert.throws(() => publicR2VideoUrl(path, "https://media.example.com"));
  assert.throws(() => publicR2VideoUrl("r2:videos/clip.mp4", "javascript:alert(1)"));
});

test("legacy public playback uses getPublicUrl without signing", () => {
  const client = { storage: { from(bucket) {
    assert.equal(bucket, "comfytr-generated-videos");
    return { getPublicUrl(path, options) {
      assert.equal(path, "owner/clip.mp4");
      assert.deepEqual(options, { download: "film.mp4" });
      return { data: { publicUrl: "https://storage.example.com/clip.mp4" } };
    } };
  } } };
  assert.equal(publicVideoForClient(client, "owner/clip.mp4", "film.mp4"), "https://storage.example.com/clip.mp4");
});
