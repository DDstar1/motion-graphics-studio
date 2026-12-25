import { SILENT_SCENE_AUDIO } from "../src/lib/clip-dialogue.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkDirectorInput,
  directorInputSchema,
  parseDirectorOutput,
  directorResponseSchemaForReferences,
} from "../src/lib/director-contract.ts";
import {
  applyCompiledClip,
  newProject,
  newClip,
} from "../src/lib/studio-model.ts";
const generated = {
  title: "Dawn",
  description: "A letter at dawn.",
  duration: 10,
  referenceIds: [],
  mode: "T2VA",
  technicalPrompt:
    "integrated_multimodal_description: [Shot 1] A letter.\noverall_soundscape: Wind.\nnon_diegetic_music: N/A",
  endState: "The letter is still on the table.",
  continuesPrevious: false,
};
const project = newProject("Letter", "A letter at dawn");
const input = directorInputSchema.parse({
  action: "plan",
  project,
  references: [],
});

test('Narration plans reject caption-only audio before clips can be saved as ready',()=>{
 const narrated={...input,project:{...input.project,kind:'narration'}};
 assert.throws(()=>parseDirectorOutput(JSON.stringify({clips:[generated]}),narrated),/compiled prompt has no spoken narration/);
 const speaking={...generated,description:'A letter at dawn. The narrator says: “Hello world.”',
  technicalPrompt:generated.technicalPrompt.replace('A letter.','A letter. Off-screen narrator says: <d>Hello world.</d>')};
 assert.equal(parseDirectorOutput(JSON.stringify({clips:[speaking]}),narrated).clips.length,1);
});

test("15-second revisions preserve the selected duration", () => {
  const target = { ...newClip(), id: "fifteen", description: generated.description, duration: 15 };
  const revision = directorInputSchema.parse({ action: "revise", clipId: target.id,
    project: { ...project, clips: [target] }, references: [] });
  assert.equal(parseDirectorOutput(JSON.stringify({ clips: [{ ...generated, duration: 15 }] }), revision).clips[0].duration, 15);
  assert.throws(() => parseDirectorOutput(JSON.stringify({ clips: [generated] }), revision), /changed the selected clip duration/);
  assert.equal(directorInputSchema.safeParse({ ...revision,
    project: { ...revision.project, clips: [{ ...target, duration: 12 }] } }).success, false);
});

test("a dialogue split keeps the approved words and the suggestions for each frame", () => {
  const speakers = ["mira", "ivo", "tessa"];
  const suggestions = speakers.map(name => ({ name, description: `${name} portrait`, category: "Character" }));
  const withDialogue = (speaker, listener, words) => ({
    ...generated, description: `@${speaker} says to @${listener}, “${words}”`,
    technicalPrompt: `integrated_multimodal_description: [Shot 1] @${speaker} says <d>[English] ${words}</d>

overall_soundscape: Room tone.

non_diegetic_music: N/A`,
  });
  const first = withDialogue("mira", "ivo", "Someone left the key.");
  const second = withDialogue("tessa", "mira", "They wanted us to find it.");
  const target = { ...newClip(), id: "exchange", description: `${first.description} ${second.description}`,
    technicalPrompt: first.technicalPrompt + second.technicalPrompt, suggestedReferences: suggestions };
  const revision = directorInputSchema.parse({ action: "revise", clipId: target.id, project: { ...project, clips: [target] }, references: [] });
  const result = parseDirectorOutput(JSON.stringify({ clips: [first, second] }), revision);
  assert.deepEqual(result.clips.map(c => c.suggestedReferences.map(r => r.name)), [["mira", "ivo"], ["mira", "tessa"]]);
  assert.equal(result.clips[1].continuesPrevious, false);
  assert.throws(() => parseDirectorOutput(JSON.stringify({ clips: [second, first] }), revision), /preserve the existing dialogue in order/);
});

test("generation schema restricts references to owned project IDs", () => {
  const schema = directorResponseSchemaForReferences(["mia", "kai"]);
  const clip = { ...generated, suggestedReferences: [], referenceIds: ["mia"] };
  assert.equal(schema.safeParse({ clips: [clip] }).success, true);
  assert.equal(schema.safeParse({ clips: [{ ...clip, referenceIds: ["invented-id"] }] }).success, false);
  assert.equal(directorResponseSchemaForReferences([]).safeParse({ clips: [clip] }).success, false);
});

test("reference prompts recover a text-only description heading without changing content", () => {
  const referenceInput = directorInputSchema.parse({ action: "plan",
    project: { ...project, referenceIds: ["room"] },
    references: [{ id: "room", name: "Room", description: "A bedroom.", url: "https://example.test/room.webp" }] });
  const prompt = ["subject_definitions: The palette uses <Picture 1>.", "summary: A title appears.",
    "retention_analysis: Preserve palette.", "integrated_multimodal_description: [Shot 1] Exact title appears.",
    "overall_soundscape: Electronic sting.", "non_diegetic_music: N/A"].join("\n");
  const clip = { ...generated, description: "A title card styled like @Room.", mode: "Ref2VA", referenceIds: ["room"], technicalPrompt: prompt };
  const result = parseDirectorOutput(JSON.stringify({ clips: [clip] }), referenceInput).clips[0];
  assert.equal(result.technicalPrompt.replace(/\n\n/g, "\n"), prompt.replace("integrated_multimodal_description:", "detailed_description:").replace("Electronic sting.", `Electronic sting. ${SILENT_SCENE_AUDIO}`));
  assert.throws(() => parseDirectorOutput(JSON.stringify({ clips: [{ ...clip,
    technicalPrompt: prompt.replace("subject_definitions:", "missing_identity:") }] }), referenceInput), /invalid H3 section order/);
  assert.throws(() => parseDirectorOutput(JSON.stringify({ clips: [{ ...clip,
    technicalPrompt: prompt + "\nintegrated_multimodal_description: Another block." }] }), referenceInput), /invalid H3 section order/);
});

test("reference prompts recover a missing summary from the readable brief", () => {
  const referenceId = "room-reference";
  const referenceInput = directorInputSchema.parse({ action: "plan",
    project: { ...project, referenceIds: [referenceId] },
    references: [{ id: referenceId, name: "Room", description: "A room.", url: "https://example.test/room.webp" }] });
  const clip = { ...generated, description: "Room waits beneath a flickering sign.",
    mode: "Ref2VA", referenceIds: [referenceId], technicalPrompt: [
      "subject_definitions: The room uses <Picture 1>.",
      "retention_analysis: Preserve the flickering sign.",
      "detailed_description: [Shot 1] The room waits beneath the sign.",
      "overall_soundscape: Quiet room tone.",
      "non_diegetic_music: N/A",
    ].join("\n") };
  const result = parseDirectorOutput(JSON.stringify({ clips: [clip] }), referenceInput).clips[0];
  assert.match(result.technicalPrompt, /summary:\n(?:@Room )?waits beneath a flickering sign\./);
  assert.ok(result.technicalPrompt.indexOf("subject_definitions:") < result.technicalPrompt.indexOf("summary:"));
  assert.ok(result.technicalPrompt.indexOf("summary:") < result.technicalPrompt.indexOf("retention_analysis:"));
});

test("duplicate owned references recover without changing Picture identity", () => {
  const referenceInput = directorInputSchema.parse({ action: "plan",
    project: { ...project, referenceIds: ["mia", "kai"] },
    references: ["mia", "kai"].map(id => ({ id, name: id, description: "A character.", url: "https://images.unsplash.com/photo-1" })) });
  const technicalPrompt = [
    "subject_definitions: Mia uses <Picture 1> and <Picture 3>; Kai uses <Picture 2>.",
    "summary: Both wait.", "retention_analysis: Preserve identities.",
    "detailed_description: [Shot 1] Mia <Picture 3> stands beside Kai <Picture 2>.",
    "overall_soundscape: Room tone.", "non_diegetic_music: N/A",
  ].join("\n");
  const result = parseDirectorOutput(JSON.stringify({ clips: [{ ...generated,
    description: "@mia stands beside @kai.", referenceIds: ["mia", "kai", "mia"], mode: "Ref2VA", technicalPrompt }] }), referenceInput).clips[0];
  assert.deepEqual(result.referenceIds, ["mia", "kai"]);
  assert.match(result.technicalPrompt, /Mia uses <Picture 1> and <Picture 1>; Kai uses <Picture 2>/);
  assert.match(result.technicalPrompt, /Mia <Picture 1> stands beside Kai <Picture 2>/);
  assert.throws(() => parseDirectorOutput(JSON.stringify({ clips: [{ ...generated,
    referenceIds: ["mia", "unknown", "mia"], mode: "Ref2VA", technicalPrompt }] }), referenceInput), /unknown/);
});
test("validates H3 output and rejects malformed sections and invented pictures", () => {
  assert.equal(
    parseDirectorOutput(JSON.stringify({ clips: [generated] }), input).clips
      .length,
    1,
  );
  assert.throws(() =>
    parseDirectorOutput(
      JSON.stringify({
        clips: [{ ...generated, technicalPrompt: "Nice scene" }],
      }),
      input,
    ),
  );
  assert.throws(() =>
    parseDirectorOutput(
      JSON.stringify({
        clips: [
          {
            ...generated,
            technicalPrompt: generated.technicalPrompt + " <Picture 1>",
          },
        ],
      }),
      input,
    ),
  );
  assert.throws(() =>
    parseDirectorOutput(
      JSON.stringify({ clips: [{ ...generated, referenceIds: ["invented"] }] }),
      input,
    ),
  );
});

test("normalizes harmless whitespace before a Ref2VA H3 heading", () => {
  const referenceId = "lyra-reference";
  const referenceInput = directorInputSchema.parse({
    action: "plan",
    project: { ...project, referenceIds: [referenceId] },
    references: [{ id: referenceId, name: "LyraVex", description: "A field agent.", url: "https://images.unsplash.com/photo-1" }],
  });
  const technicalPrompt = [
    "subject_definitions: Lyra is <Picture 1>.",
    "summary: Lyra waits in the rain.",
    "retention_analysis: Hold on the red lights.",
    " detailed_description: [Shot 1] Lyra watches the alley.",
    "overall_soundscape: Cold rain.",
    "non_diegetic_music: None.",
  ].join("\n");
  const result = parseDirectorOutput(JSON.stringify({ clips: [{
    ...generated, referenceIds: [referenceId], mode: "Ref2VA", technicalPrompt,
  }] }), referenceInput);
  assert.match(result.clips[0].technicalPrompt, /\ndetailed_description:/);
});
test("server contract rejects missing references and re-planning while allowing completed clip revisions", () => {
  assert.throws(() =>
    checkDirectorInput({
      ...input,
      project: { ...project, referenceIds: ["missing"] },
    }),
  );
  const clip = { ...newClip(0), description: "A letter", status: "validated" };
  assert.throws(() =>
    checkDirectorInput({ ...input, project: { ...project, clips: [clip] } }),
  );
  assert.doesNotThrow(() =>
    checkDirectorInput({
      ...input,
      action: "revise",
      clipId: clip.id,
      project: { ...project, clips: [clip] },
    }),
  );
});
test("revision atomically updates both prompts, preserves history and marks later drafts stale", () => {
  const first = {
    ...newClip(0),
    ...generated,
    technicalPrompt: "old",
    pendingDescription: "new",
    requestedChange: "slower",
  };
  const second = newClip(1);
  const p = { ...project, clips: [first, second] };
  const next = applyCompiledClip(p, first.id, generated, "response-test");
  assert.equal(next.clips[0].technicalPrompt, generated.technicalPrompt);
  assert.equal(next.clips[0].description, generated.description);
  assert.equal(next.clips[0].pendingDescription, undefined);
  assert.equal(next.clips[0].promptHistory[0].technicalPrompt, "old");
  assert.equal(next.clips[1].continuityStale, true);
  assert.equal(p.clips[0].technicalPrompt, "old");
  const locked = { ...p, clips: [{ ...first, status: "validated" }] };
  const revised = applyCompiledClip(locked, first.id, generated, "response-test");
  assert.equal(revised.clips[0].status, "draft");
  assert.equal(revised.clips[0].technicalPrompt, generated.technicalPrompt);
});

test('reference suggestions carry portable style context without accumulating stale styles',async()=>{
 const {withReferenceImageStyle}=await import('../src/lib/visual-directions.ts');
 const subject='A quiet dusk street with a warm apartment doorway.';
 const animated=withReferenceImageStyle(subject,'Animated','9:16');
 assert.match(animated,/Visual style: Animated/);
 assert.match(animated,/2D illustration/);
 assert.match(animated,/Frame shape: 9:16/);
 assert.ok(animated.endsWith(subject));
 assert.equal(withReferenceImageStyle(animated,'Animated','9:16'),animated);
 const cinematic=withReferenceImageStyle(animated,'Cinematic','16:9');
 assert.doesNotMatch(cinematic,/Visual style: Animated/);
 assert.ok(cinematic.endsWith(subject));
});

test('narration projects can recreate the whole plan, while other projects retain the existing-plan guard',()=>{
 const p={...project,kind:'narration',clips:[{...newClip(0),description:'A narrator speaks.'}]};
 assert.doesNotThrow(()=>checkDirectorInput(directorInputSchema.parse({action:'plan',project:p,references:[]})));
 assert.throws(()=>checkDirectorInput(directorInputSchema.parse({action:'plan',project:{...p,kind:'idea'},references:[]})),/already has clips/);
});
test('per-clip visual revisions cannot replace narration words',()=>{
 const description='The off-screen narrator says “Hello world.”';
 const prompt='integrated_multimodal_description: [Shot 1] A quiet landscape. The off-screen narrator says <d>[English] Hello world.</d>\noverall_soundscape: Wind.\nnon_diegetic_music: N/A';
 const clip={...newClip(0),description,technicalPrompt:prompt,requestedChange:'Change narration to Goodbye world.'};
 const p={...project,kind:'narration',clips:[clip]};
 const input=directorInputSchema.parse({action:'revise',clipId:clip.id,project:p,references:[]});
 const output={clips:[{...generated,description:'The off-screen narrator says “Goodbye world.”',technicalPrompt:prompt.replace('Hello world.','Goodbye world.')} ]};
 assert.throws(()=>parseDirectorOutput(JSON.stringify(output),input),/Change narration in Story/);
});

test('audio-first narration restores omitted readable speech but blocks changed words and redistributed beats',()=>{
 const text='Keep going.';
 const narrated={...input,project:{...input.project,kind:'narration',narrationBeats:[{text,sourceOffset:0,duration:2}]}};
 const clip={...generated,description:'A traveller walks toward sunrise.',technicalPrompt:generated.technicalPrompt.replace('A letter.','A traveller walks. Off-screen narrator says: <d>Keep going.</d>')};
 const result=parseDirectorOutput(JSON.stringify({clips:[clip]}),narrated);
 assert.match(result.clips[0].description,/Keep going/);
 assert.equal(result.clips[0].technicalPrompt.replace(/\n+/g,"\n"),clip.technicalPrompt);
 assert.throws(()=>parseDirectorOutput(JSON.stringify({clips:[{...clip,technicalPrompt:clip.technicalPrompt.replace('Keep going.','Stop now.')}]}),narrated),/changed the narrator/);
 assert.throws(()=>parseDirectorOutput(JSON.stringify({clips:[clip,clip]}),narrated),/changed the narrator/);
});
