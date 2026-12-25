import test from "node:test";
import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { voiceBenchmarks } from "../src/lib/voice-benchmark.ts";

test("every test uses the exact same four seeded cuts and public references", async () => {
  const projects = await voiceBenchmarks();
  assert.equal(new Set(projects.map(p => p.id)).size, 8);
  const first = projects[0].clips;
  assert.equal(new Set(first.map(c => c.seed)).size, 4);
  assert.equal(new Set(first.map(c => c.line)).size, 4);
  const outputs = new Set();
  for (const p of projects) {
    assert.equal(p.clips.length, 4);
    for (const [i, clip] of p.clips.entries()) {
      const graph = clip.workflow;
      const sampler = graph["1"].inputs;
      const { clips } = JSON.parse(sampler.clips_json);
      assert.equal(clips.length, 1);
      assert.deepEqual([clips[0].prompt, clips[0].seed, clips[0].duration, clips[0].loras],
        [first[i].prompt, first[i].seed, 11, []]);
      assert.equal(graph["100"].inputs.value, first[i].prompt);
      assert.ok(clip.prompt.includes(clip.line));
      assert.match(clip.prompt, /<Audio 1> is the voice reference for @zainab/);
      assert.match(clip.prompt, /<Picture 1>/);
      assert.deepEqual(clip.images, first[i].images);
      assert.deepEqual(clip.audios, first[i].audios);
      for (const asset of [clip.images[0], clip.audios[0]]) {
        assert.ok(statSync(new URL('../public'+asset.path, import.meta.url)).size > 1000);
      }
      assert.equal(graph[sampler.ref_audio_1[0]].inputs.audio, clip.audios[0].name);
      assert.equal(graph[graph["21"].inputs.ref_1[0]].inputs.image, clip.images[0].name);
      assert.deepEqual([sampler.width, sampler.height, graph["2"].inputs.fps], [1152,640,24]);
      outputs.add(graph["2"].inputs.filename_prefix);
    }
  }
  assert.equal(outputs.size, 32);
});

test("exported graph and worker flags match the advertised test settings", async () => {
  for (const p of await voiceBenchmarks()) {
    const graph = p.clips[0].workflow;
    const sampler = graph["1"].inputs;
    const omni = p.model === "FastH3 Omni";
    assert.equal(sampler.steps, p.steps);
    assert.deepEqual([sampler.sampler_name, sampler.scheduler], omni ? ["euler","simple"] : ["res_multistep","beta"]);
    assert.equal(graph["3"].inputs.unet_name.startsWith("fasth3_"), omni);
    for (const file of [graph["3"].inputs.unet_name, graph["4"].inputs.clip_name])
      assert.ok(file.includes(p.precision.toLowerCase()));
    assert.deepEqual(sampler.model, [omni ? "7" : "3",0]);
    if (omni) assert.deepEqual(graph["7"].inputs, {model:["3",0], shift_video:12, shift_audio:3});
    assert.deepEqual(p.workerArgs, p.attention === "Native" ? [] : ["--use-sage-attention"]);
  }
});
