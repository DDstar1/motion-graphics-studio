import assert from "node:assert/strict";
import test from "node:test";
import { assembleH3Workflow, earlierClipBlock, clipRenderDuration, normalizeRenderSteps, RENDER_STEPS } from "../src/lib/render-workflow.ts";
import { samplingSettings, assertSamplingSettings, assertSamplingGraph } from "../src/lib/render-sampling.ts";

test("open pages submitting the previous step count are upgraded without accepting arbitrary settings", () => {
  for (const steps of [20,22,"22",999,0]) {
    const workflow = { "1": { class_type: "MiniMaxH3Extender", inputs: { steps,
      sampler_name: "res_multistep", scheduler: "beta", model: ["3", 0], clips_json: JSON.stringify({clips:[{id:"first",loras:[]}]}) } },
      "2": { class_type: "Other", inputs: { steps: 22 } } };
    normalizeRenderSteps(workflow);
    assert.equal(workflow["1"].inputs.steps, Number(steps) === 22 || Number(steps) === 20 ? RENDER_STEPS : steps);
    assert.equal(workflow["2"].inputs.steps, 22);
  }
});

test("Enhanced selects BF16 while keeping resolution independent of motion fidelity", async () => {
  const clip = { id: "enhanced", title: "Enhanced", description: "Motion", duration: 6,
    referenceIds: [], status: "draft", image: "", technicalPrompt: "Natural movement",
    renderProfile: "enhanced", quality: "draft" };
  const project = { id: "project", title: "Project", story: "", ratio: "16:9",
    style: "Cinematic", image: "", referenceIds: [], clips: [clip], updatedAt: new Date().toISOString() };
  const result = await assembleH3Workflow(project, clip, []);
  assert.equal(result.workflow["3"].inputs.unet_name, "minimax_h3_ref2va_pruned_bf16.safetensors");
  assert.deepEqual([result.workflow["1"].inputs.width, result.workflow["1"].inputs.height], [832, 480]);
});

test('unknown reference handles block workflow creation before image downloads, while quoted watermarks are literal',async()=>{
 const clip={id:'clip',title:'Scene',description:'@Whisprs stays below.',duration:10,
  referenceIds:[],status:'draft',image:'',technicalPrompt:'A quiet scene with no spoken dialogue.'};
 const project={id:'project',title:'Project',story:'',ratio:'16:9',style:'Cinematic',
  image:'',referenceIds:[],clips:[clip],updatedAt:new Date().toISOString()};
 await assert.rejects(assembleH3Workflow(project,clip,[]),/@Whisprs has no matching image/);
 const quoted={...clip,description:'A watermark reads "@Whisprs".'};
 assert.ok((await assembleH3Workflow({...project,clips:[quoted]},quoted,[])).workflow);
});

test("projects default to 16-step no-Turbo while 20-step baseline and Turbo remain available", async () => {
  const clip = { id: "trial", title: "Trial", description: "Motion", duration: 15,
    referenceIds: [], status: "draft", image: "", technicalPrompt: "Natural movement", quality: "standard" };
  const project = { id: "project", title: "Project", story: "", ratio: "9:16",
    style: "Cinematic", image: "", referenceIds: [], clips: [clip], updatedAt: new Date().toISOString() };
  const baseline = await assembleH3Workflow({ ...project, samplingPreset: "baseline" }, clip, []);
  const standard = await assembleH3Workflow(project, clip, []);
  const trial = await assembleH3Workflow(project, clip, []);
  assert.equal(baseline.workflow["1"].inputs.steps, 20);
  assert.equal(standard.workflow["1"].inputs.steps, 16);
  assert.deepEqual(JSON.parse(standard.workflow["1"].inputs.clips_json).clips[0].loras, []);
  assert.equal(trial.workflow["1"].inputs.steps, 16);
  const turbo = await assembleH3Workflow({ ...project, samplingPreset: "ref2va-turbo-8step" }, clip, []);
  assert.equal(turbo.workflow["1"].inputs.steps, 8);
  assert.deepEqual([standard.workflow["1"].inputs.width, standard.workflow["1"].inputs.height], [640, 1152]);
  assertSamplingSettings(standard.workflow["1"].inputs, "ref2va-16step");
  assertSamplingGraph(standard.workflow, "ref2va-16step");
  assert.throws(() => assertSamplingSettings(standard.workflow["1"].inputs, "baseline"), /sampling settings/);
});

test("assembles the validated prefix and current clip into an API workflow", async () => {
  const first = {
    id: "first",
    title: "First",
    description: "First",
    duration: 6,
    referenceIds: [],
    status: "validated",
    image: "",
    technicalPrompt: "first technical prompt",
  };
  const second = {
    ...first,
    id: "second",
    title: "Second",
    status: "draft",
    technicalPrompt: "second technical prompt",
  };
  const project = {
    id: "project",
    title: "Project",
    story: "",
    ratio: "16:9",
    style: "Cinematic",
    image: "",
    referenceIds: [],
    clips: [first, second],
    updatedAt: new Date().toISOString(),
  };
  const result = await assembleH3Workflow(project, second, []);
  assert.equal(result.workflow["1"].inputs.steps, RENDER_STEPS);
  assert.deepEqual(JSON.parse(result.workflow["1"].inputs.clips_json).clips[1].loras, samplingSettings().loras);
  assertSamplingSettings(result.workflow["1"].inputs);
  assertSamplingGraph(result.workflow);
  const state = JSON.parse(result.workflow["1"].inputs.clips_json);
  assert.deepEqual(
    state.clips.map((clip) => clip.validated),
    [true, false],
  );
  assert.deepEqual(
    [result.workflow["1"].inputs.width, result.workflow["1"].inputs.height],
    [1152, 640],
  );
  assert.equal(
    result.workflow["2"].class_type,
    "MiniMaxH3MotionContextDiskFinalDecode",
  );
  assert.equal(result.images.length, 0);
});

test("rejects a target whose earlier clip is still editable", async () => {
  const clip = {
    id: "first",
    title: "First",
    description: "First",
    duration: 6,
    referenceIds: [],
    status: "draft",
    image: "",
    technicalPrompt: "prompt",
  };
  const target = { ...clip, id: "second" };
  const project = {
    id: "project",
    title: "Project",
    story: "",
    ratio: "16:9",
    style: "Cinematic",
    image: "",
    referenceIds: [],
    clips: [clip, target],
    updatedAt: new Date().toISOString(),
  };
  await assert.rejects(
    () => assembleH3Workflow(project, target, []),
    /(Generate|Clip 1 changed)/,
  );
});

test("a <d> dialogue tag attaches the speaker's voice even without a speech verb", async () => {
  // Wording from a real clip whose tagged voice was dropped.
  const prompt = "@devon delivers a respectful appeal in a crisp, earnest young American male voice (S1): " +
    "<d>[English] I'm just trying to be fair here.</d> Arthur delivers the final response (S2): " +
    "<d>[English] Take it at the asking price.</d>";
  const clip = { id: "walk", title: "Walk Away", description: "Devon: I'm just trying to be fair here. Arthur: Take it at the asking price.", duration: 10,
    referenceIds: ["devon"], status: "draft", image: "", technicalPrompt: prompt };
  const project = { id: "project", title: "Project", story: "", ratio: "9:16", style: "Cinematic",
    image: "", referenceIds: ["devon"], clips: [clip], updatedAt: new Date().toISOString() };
  const devon = { id: "devon", name: "Devon", slug: "devon", description: "", url: "", category: "Character",
    storagePath: "refs/devon.png", voiceStoragePath: "personal/voice-id/voice.wav" };
  const result = await assembleH3Workflow(project, clip, [devon]);
  assert.deepEqual(result.audios.map((audio) => audio.path), ["personal/voice-id/voice.wav"]);
  assert.match(result.workflow["100"].inputs.value, /<Audio 1> is the voice reference for @devon/);
  // A real line outranks an incidental "no dialogue" phrase elsewhere.
  const mixed = { ...clip, technicalPrompt: `${prompt} Grant watches with no dialogue.` };
  assert.equal((await assembleH3Workflow({ ...project, clips: [mixed] }, mixed, [devon])).audios.length, 1);
  // A silent scene still sends no voice sample.
  const silent = { ...clip, technicalPrompt: "Devon waits in the lobby. No spoken dialogue." };
  assert.equal((await assembleH3Workflow({ ...project, clips: [silent] }, silent, [devon])).audios.length, 0);
});


test("new story renders use 11 seconds and leave the planned duration intact", async () => {
  const clip = { id: "speakers", title: "The numbers", description: "Two people talk.", duration: 13,
    referenceIds: [], status: "draft", image: "", technicalPrompt: "A steady two-shot." };
  const project = { id: "project", title: "Project", story: "", ratio: "9:16",
    style: "Cinematic", image: "", referenceIds: [], clips: [clip], updatedAt: new Date().toISOString() };
  const { workflow } = await assembleH3Workflow(project, clip, []);
  const plan = JSON.parse(workflow["1"].inputs.clips_json);
  assert.equal(plan.clips[0].duration, 11);
  assert.equal(clip.duration, 13);
  assert.equal(clipRenderDuration("idea", 10), 11);
  assert.equal(clipRenderDuration("narration", 15), 15);
});

test("a new version changes only its own seed and names the earlier clip that blocks it", async () => {
  const clip = (id, extra) => ({ id, title: id, description: id, duration: 10, referenceIds: [], status: "validated", image: "", technicalPrompt: id, videoUrl: "v", ...extra });
  const build = async (clips, index) => JSON.parse((await assembleH3Workflow({ id: "p", title: "P", story: "", ratio: "16:9", style: "Cinematic",
    image: "", referenceIds: [], updatedAt: "", clips }, clips[index], [])).workflow["1"].inputs.clips_json).clips.map(item => item.seed);
  const first = await build([clip("a"), clip("b", { revision: 1, status: "draft" })], 1);
  assert.deepEqual(await build([clip("a"), clip("b", { status: "draft" })], 1), first, "a retry of the first version is unchanged");
  const second = await build([clip("a", { revision: 4 }), clip("b", { revision: 2, status: "draft" })], 1);
  assert.equal(second[0], first[0]);
  assert.notEqual(second[1], first[1]);

  assert.equal(earlierClipBlock([clip("a"), clip("b")], 1), null);
  assert.match(earlierClipBlock([clip("a", { status: "draft" }), clip("b")], 1), /Clip 1 changed after its video was made/);
  assert.match(earlierClipBlock([clip("a", { status: "draft", videoUrl: undefined }), clip("b")], 1), /Generate Clip 1 first/);
  assert.equal(earlierClipBlock([clip("a", { status: "draft" }), clip("b", { continuesPrevious: false })], 1), null, "a new scene is independent");
});
