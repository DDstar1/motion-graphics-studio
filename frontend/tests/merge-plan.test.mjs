import test from "node:test";
import assert from "node:assert/strict";
import { mergeSources } from "../src/lib/merge-plan.ts";

const clip = (id, continues = false) => ({ id, status: "validated", video_url: `${id}.mp4`, continues_previous: continues });
test("merge uses the final full export per chain without duplicating earlier footage", () => {
  assert.deepEqual(mergeSources([clip("a"), clip("b"), clip("c"), clip("d", true)]), ["a.mp4", "b.mp4", "d.mp4"]);
  assert.deepEqual(mergeSources([clip("a"), clip("b", true), clip("c", true)]), ["c.mp4"]);
});
test("merge requires a saved video but does not require finished prompts or all clips", () => {
  assert.throws(() => mergeSources([]), /at least one/);
  assert.deepEqual(mergeSources([{ ...clip("a"), status: "ready" }]), ["a.mp4"]);
  assert.throws(() => mergeSources([{ ...clip("a"), video_url: null }]), /at least one/);
});
test("current R2 delivery includes every isolated clip, including continued clips",()=>{
 const clips=[clip('a'),clip('b',true),clip('c',true)].map(c=>({...c,video_url:`r2:videos/${c.id}.mp4`}));
 assert.deepEqual(mergeSources(clips),['r2:videos/a.mp4','r2:videos/b.mp4','r2:videos/c.mp4']);
});

test('partial R2 projects skip unfinished clips and keep available clips in story order',()=>{
 const rows=[clip('a'),{...clip('b',true),video_url:null},{...clip('c'),status:'draft'}].map(c=>({...c,video_url:c.video_url?`r2:videos/${c.id}.mp4`:null}));
 assert.deepEqual(mergeSources(rows),['r2:videos/a.mp4','r2:videos/c.mp4']);
});
test('an unfinished continuation retains the latest available legacy take export',()=>{
 assert.deepEqual(mergeSources([clip('a'),{...clip('b',true),video_url:null},clip('c')]),['a.mp4','c.mp4']);
});
