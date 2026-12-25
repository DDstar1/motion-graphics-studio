import test from "node:test";
import assert from "node:assert/strict";

test("clips following the story show which story setting they use", async () => {
  // playback-settings.tsx is JSX; check the pure label helper through its source.
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../src/components/playback-settings.tsx", import.meta.url), "utf8");
  const body = /export function storyDefaultLabel\(inherited: string \| undefined\) \{\s*return ([^;]+);/.exec(source)[1];
  const storyDefaultLabel = new Function("inherited", `return ${body};`);
  assert.equal(storyDefaultLabel("ElevenLabs"), "Story default (ElevenLabs)");
  assert.equal(storyDefaultLabel("Off"), "Story default (Off)");
  assert.equal(storyDefaultLabel(undefined), "Story default");
});
