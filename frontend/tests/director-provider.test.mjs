import { test } from "node:test";
import assert from "node:assert/strict";
import { repairStoryDialoguePlan, runDirector } from "../src/lib/server/director.ts";
import { spokenLines } from "../src/lib/clip-dialogue.ts";
import { storyDialogueSyllables } from "../src/lib/director-contract.ts";

test("provider request uses the requested model, server key and pinned hosted skill; rejects unconsulted skill", async () => {
  const previousFetch = globalThis.fetch;
  const previous = {
    key: process.env.CHATGPT_KEY,
    id: process.env.OPENAI_DIRECTOR_SKILL_ID,
    version: process.env.OPENAI_DIRECTOR_SKILL_VERSION,
  };
  process.env.CHATGPT_KEY = "test-only";
  process.env.OPENAI_DIRECTOR_SKILL_ID = "skill_test";
  process.env.OPENAI_DIRECTOR_SKILL_VERSION = "1";
  const clip = {
    title: "Letter",
    description: "A letter.",
    duration: 10,
    referenceIds: [],
    mode: "T2VA",
    technicalPrompt:
      "integrated_multimodal_description: A letter.\noverall_soundscape: Wind.\nnon_diegetic_music: N/A",
    endState: "A letter on the table.",
    continuesPrevious: false,
  };
  const input = {
    action: "plan",
    project: {
      id: "p",
      title: "Letter",
      story: "A letter at dawn",
      style: "Cinematic",
      ratio: "16:9",
      referenceIds: [],
      clips: [],
    },
    references: [],
  };
  let includeShell = true;
  let temporaryFailures = 1;
  let calls = 0;
  globalThis.fetch = async (url, options) => {
    calls++;
    assert.equal(String(url), "https://api.openai.com/v1/responses");
    const body = JSON.parse(options.body);
    assert.equal(body.model, "gpt-5.6-luna");
    assert.deepEqual(body.reasoning, {
      effort: "medium",
      mode: "standard",
      summary: "auto",
    });
    assert.equal(body.store, true);
    assert.equal(body.tool_choice, "required");
    assert.equal(body.text.verbosity, "high");
    assert.equal(body.text.format.schema.properties.clips.items.properties.referenceIds.maxItems, 0);
    const mainInstructions = body.input.find(item => item.role === "developer" && item.content?.some(part => part.text?.includes("production blueprint"))).content[0].text;
    assert.match(mainInstructions, /production blueprint/);
    assert.match(mainInstructions, /instead of meeting a minimum word count/);
    assert.match(mainInstructions, /A static camera does not mean static people/);
    assert.match(mainInstructions, /never repeat a prior clip's line/);
    assert.match(mainInstructions, /Never quote completed dialogue/);
    assert.match(mainInstructions, /never a transcript/);
    assert.match(mainInstructions, /Literal immobilization/);
    assert.match(mainInstructions, /Keep at most two main characters visible at any instant/);
    assert.match(mainInstructions, /Prefer a cut between clips for that handoff/);
    assert.match(mainInstructions, /Avoid panning, zooming, orbiting/);
    assert.match(mainInstructions, /one physical presence/);
    assert.deepEqual(body.tools[0].environment.skills, [
      { type: "skill_reference", skill_id: "skill_test", version: "1" },
    ]);
    assert.equal(body.tools[0].environment.network_policy.type, "disabled");
    assert.equal(body.input[0].role, "developer");
    const narrationInstructions = mainInstructions;
    if (input.project.kind === "narration") {
      assert.match(narrationInstructions, /22–27 spoken words per ten seconds/);
      assert.match(narrationInstructions, /group adjacent short sentences/);
      assert.match(narrationInstructions, /retain the selected clip duration, boundaries, and exact quoted spoken words/);
      assert.match(narrationInstructions, /brief pauses at punctuation/);
      assert.doesNotMatch(narrationInstructions, /15–24 words/);
      assert.match(narrationInstructions, /including while the narrator speaks and during speech pauses/);
      assert.match(narrationInstructions, /never mute, gate, pump, or fade the bed away/);
      assert.match(narrationInstructions, /same background character and level across all clips/);
      assert.match(narrationInstructions, /silence, no music or a deliberate sound change takes precedence/);
    } else assert.doesNotMatch(narrationInstructions, /NARRATION PROJECT:/);
    if (temporaryFailures-- > 0)
      return Response.json({ error: { message: "Temporary provider error", type: "server_error" } }, { status: 500 });
    return new Response(
      JSON.stringify({
        id: "resp_test",
        object: "response",
        status: "completed",
        model: body.model,
        output: [
          ...(includeShell
            ? [
                {
                  id: "shell_test",
                  type: "shell_call",
                  status: "completed",
                  action: { commands: ["cat SKILL.md"] },
                },
              ]
            : []),
          {
            type: "message",
            id: "msg_test",
            role: "assistant",
            status: "completed",
            content: [
              {
                type: "output_text",
                text: JSON.stringify({ clips: [clip] }),
                annotations: [],
              },
            ],
          },
        ],
      }),
      { headers: { "Content-Type": "application/json" } },
    );
  };
  try {
    const result = await runDirector(input);
    assert.equal(calls, 2, "one temporary server failure is retried");
    assert.match(result.clips[0].technicalPrompt, /^integrated_multimodal_description: A letter\.\n\noverall_soundscape: Wind\./);
    assert.match(result.clips[0].technicalPrompt, /non_diegetic_music: N\/A$/);
    input.project.kind = "narration";
    const originalPrompt = clip.technicalPrompt, originalDescription = clip.description;
    clip.description = 'A letter. The off-screen narrator says: “Keep going.”';
    clip.technicalPrompt = 'integrated_multimodal_description: A letter. Narrator: <d>Keep going.</d>\noverall_soundscape: Wind.\nnon_diegetic_music: N/A';
    await runDirector(input);
    clip.technicalPrompt = originalPrompt; clip.description = originalDescription;
    delete input.project.kind;
    includeShell = false;
    await assert.rejects(() => runDirector(input), /did not consult/);
    temporaryFailures = 2;
    const beforeFailure = calls;
    await assert.rejects(() => runDirector(input), error => error.status === 500);
    assert.equal(calls - beforeFailure, 2, "persistent failures stop after one retry");
  } finally {
    globalThis.fetch = previousFetch;
    for (const [name, value] of [
      ["CHATGPT_KEY", previous.key],
      ["OPENAI_DIRECTOR_SKILL_ID", previous.id],
      ["OPENAI_DIRECTOR_SKILL_VERSION", previous.version],
    ]) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test('narration alignment retries planning once, preserves approved text, and gives a safe final message',async()=>{
 const before={...process.env},oldFetch=globalThis.fetch;
 Object.assign(process.env,{CHATGPT_KEY:'test',OPENAI_DIRECTOR_SKILL_ID:'skill_test',OPENAI_DIRECTOR_SKILL_VERSION:'1'});
 let calls=0,alwaysBad=false;
 const input=()=>({action:'plan',project:{id:'p',title:'Test',story:'Narrator says: "Keep going."',kind:'narration',style:'Animated',ratio:'9:16',referenceIds:[],clips:[],narrationBeats:[{text:'Keep going.',duration:2,sourceOffset:0}]},references:[]});
 globalThis.fetch=async(_url,options)=>{
  calls++;const body=JSON.parse(options.body);
  const bad=alwaysBad||calls===1;
  const clip={title:'Dawn',description:'The narrator says: "Keep going."',duration:10,referenceIds:[],mode:'T2VA',endState:'A traveller at dawn.',continuesPrevious:false,
   technicalPrompt:'integrated_multimodal_description: [Shot 1] A traveller. Off-screen narrator says: <d>'+ (bad?'Stop now.':'Keep going.')+'</d>\noverall_soundscape: Wind.\nnon_diegetic_music: N/A'};
  return Response.json({id:'resp_test',object:'response',status:'completed',model:body.model,output:[{id:'shell_test',type:'shell_call',status:'completed',action:{commands:['cat SKILL.md']}},{id:'msg_test',type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:JSON.stringify({clips:[clip]}),annotations:[]}]}]});
 };
 try{
  const result=await runDirector(input());assert.equal(calls,2);assert.match(result.clips[0].technicalPrompt,/Keep going/);
  calls=0;alwaysBad=true;
  await assert.rejects(runDirector(input()),e=>{assert.match(e.message,/saved audio are safe/);assert.doesNotMatch(e.message,/speech missing|Recompile/);return true;});
  assert.equal(calls,2);
 }finally{globalThis.fetch=oldFetch;for(const k of Object.keys(process.env))if(!(k in before))delete process.env[k];Object.assign(process.env,before);}
});


test("timing repair preserves exact words, voice tags and H3 sections without a provider request", async () => {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("Timing repair must not call a provider"); };
  const words = "Look at the numbers with me for ten seconds. The building hasn't had a kitchen remodel since twenty-eighteen. Thirty-three hundred puts you twelve percent above market. Do you see it?";
  try {
    for (const mode of ["T2VA", "Ref2VA"]) for (const tag of ["d", "n"]) {
      const referenceIds = mode === "Ref2VA" ? ["ada"] : [];
      const headers = mode === "Ref2VA"
        ? "subject_definitions: Devon uses <Picture 1>.\nsummary: A negotiation.\nretention_analysis: Keep Devon’s face.\ndetailed_description:"
        : "integrated_multimodal_description:";
      const original = { title: "Numbers", description: 'A sign reads "Open". Devon says: '+JSON.stringify(words), duration: 13,
        referenceIds, suggestedReferences: [], mode,
        technicalPrompt: headers+" Devon holds position. "+`<${tag}>[English] ${words}</${tag}>`+"\noverall_soundscape: Room tone.\nnon_diegetic_music: N/A",
        endState: "Devon holds position.", continuesPrevious: false };
      const input = { action: "plan", project: { id: "p", title: "Numbers", story: "The narrator says: "+JSON.stringify(words), kind: "idea",
        style: "Cinematic", ratio: "16:9", referenceIds, clips: [] },
        references: referenceIds.map(id=>({id,name:"Devon",url:"https://example.com/devon.png",description:"Devon"})) };
      const plan = await repairStoryDialoguePlan(JSON.stringify({ clips: [original] }), input, { traceId: "test" });
      assert.equal(plan.clips.length, 2);
      for (const clip of plan.clips) {
        assert.match(clip.technicalPrompt, mode === "T2VA" ? /^integrated_multimodal_description:/ : /^subject_definitions:/);
        assert.match(clip.technicalPrompt, /overall_soundscape: Room tone\.\n\nnon_diegetic_music: N\/A$/);
        assert.match(clip.description, /A sign reads "Open"/);
        assert.ok(storyDialogueSyllables(clip.technicalPrompt)<=44);
        assert.equal(clip.technicalPrompt.includes("<n>"), tag==="n");
      }
      assert.equal(plan.clips.flatMap(c=>spokenLines(c.technicalPrompt)).join(" "),words);
    }
  } finally { globalThis.fetch = previousFetch; }
});

test("an over-budget unified narration plan finishes with one model request", async () => {
  const previousFetch=globalThis.fetch, saved={...process.env};
  Object.assign(process.env,{CHATGPT_KEY:"test",OPENAI_DIRECTOR_SKILL_ID:"skill_test",OPENAI_DIRECTOR_SKILL_VERSION:"1"});
  const words=Array(50).fill("go").join(" ")+".";
  const input={action:"plan",references:[],project:{id:"p",title:"Test",kind:"scene",story:"Narrator says: "+JSON.stringify(words),style:"Cinematic",ratio:"16:9",referenceIds:[],clips:[]}};
  let calls=0;
  globalThis.fetch=async(_url,options)=>{
    calls++;
    const body=JSON.parse(options.body);
    assert.ok(body.input.some(item=>item.content?.some(part=>part.text?.includes("PRECOMPUTED SOURCE BUDGET"))));
    return Response.json({id:"resp_test",status:"completed",model:"test",output:[{type:"shell_call"},{type:"message",content:[{type:"output_text",text:JSON.stringify({clips:[{
      title:"Walk",description:"The narrator says: "+JSON.stringify(words),duration:13,mode:"T2VA",referenceIds:[],continuesPrevious:false,endState:"A traveller waits.",
      technicalPrompt:"integrated_multimodal_description: A traveller waits. Narrator says <n>[English] "+words+"</n>\noverall_soundscape: Wind.\nnon_diegetic_music: N/A",
    }]})}]}]});
  };
  try {
    const plan=await runDirector(input,{traceId:"test"});
    assert.equal(calls,1);
    assert.equal(plan.clips.length,2);
    assert.equal(plan.clips.flatMap(c=>spokenLines(c.technicalPrompt)).join(" "),words);
    assert.ok(plan.clips.every(c=>c.technicalPrompt.includes("<n>") && !c.technicalPrompt.includes("<d>") && storyDialogueSyllables(c.technicalPrompt)<=44));
  } finally {globalThis.fetch=previousFetch;process.env=saved;}
});
test("a silent clip update survives voice cues that remain after the automatic retry", async () => {
  const previousFetch = globalThis.fetch, saved = { ...process.env };
  Object.assign(process.env, { CHATGPT_KEY: "test-only", OPENAI_DIRECTOR_SKILL_ID: "skill_test", OPENAI_DIRECTOR_SKILL_VERSION: "1" });
  const brief = "Claire opens one hand toward Devon. The moment lands through eye contact rather than words.";
  const prompt = scene => `integrated_multimodal_description: [Shot 1] ${scene}\n\noverall_soundscape: Rain.\n\nnon_diegetic_music: Piano.`;
  const clip = scene => ({ title: "Reframe", description: brief, duration: 10, referenceIds: [], suggestedReferences: [], mode: "T2VA",
    technicalPrompt: prompt(scene), endState: "Devon considers the idea.", continuesPrevious: false });
  const input = { action: "revise", clipId: "c", references: [], project: { id: "p", title: "Cafe", story: "Two friends meet in a cafe.",
    style: "Cinematic", ratio: "16:9", referenceIds: [], clips: [{ id: "c", title: "Reframe", description: brief, duration: 10,
      referenceIds: [], status: "draft", technicalPrompt: prompt("Claire gestures."), endState: "" }] } };
  let calls = 0, scene = "";
  globalThis.fetch = async () => { calls++; return Response.json({ id: `resp_${calls}`, model: "test", status: "completed", output: [
    { type: "shell_call" }, { type: "message", content: [{ type: "output_text", text: JSON.stringify({ clips: [clip(scene)] }) }] }] }); };
  const context = { traceId: "test", userId: "test", projectId: "p", feature: "director" };
  try {
    scene = "Claire opens her hand. Neither Claire nor Devon speaks.";
    const silent = await runDirector(input, context);
    assert.equal(calls, 1, "a sentence describing silence needs no retry");
    assert.match(silent.clips[0].technicalPrompt, /Neither Claire nor Devon speaks\./);
    calls = 0; scene = "Claire speaks softly to Devon.";
    const softened = await runDirector(input, context);
    assert.equal(calls, 2, "a real cue still gets one Director retry");
    assert.match(softened.clips[0].technicalPrompt, /Claire gestures softly to Devon\./);
  } finally { globalThis.fetch = previousFetch; process.env = saved; }
});

test("changed dialogue is retried once with the creator's exact words", async () => {
  const previousFetch = globalThis.fetch, saved = { ...process.env };
  Object.assign(process.env, { CHATGPT_KEY: "test-only", OPENAI_DIRECTOR_SKILL_ID: "skill_test", OPENAI_DIRECTOR_SKILL_VERSION: "1" });
  const line = "She instructed me to give you this after her burial.";
  const brief = `Uche turns back and says, “${line}” Then he leaves.`;
  const prompt = words => `integrated_multimodal_description: [Shot 1] Uche says: <d>[English] ${words}</d>\n\noverall_soundscape: Air conditioner.\n\nnon_diegetic_music: Piano.`;
  const input = { action: "revise", clipId: "c", references: [], project: { id: "p", title: "Burial", story: "A lawyer visits.",
    style: "Cinematic", ratio: "16:9", referenceIds: [], clips: [{ id: "c", title: "Burial", description: "Old brief.", pendingDescription: brief, duration: 10,
      referenceIds: [], status: "draft", technicalPrompt: prompt("Take this."), endState: "" }] } };
  let replies = [];
  const requests = [];
  globalThis.fetch = async (_url, options) => {
    requests.push(JSON.stringify(JSON.parse(options.body).input));
    const words = replies.shift();
    return Response.json({ id: `resp_${requests.length}`, model: "test", status: "completed", output: [{ type: "shell_call" },
      { type: "message", content: [{ type: "output_text", text: JSON.stringify({ clips: [{ title: "Burial", description: `Uche says, “${words}” Then he leaves.`, duration: 10,
        referenceIds: [], suggestedReferences: [], mode: "T2VA", technicalPrompt: prompt(words), endState: "Uche is gone.", continuesPrevious: false }] }) }] }] });
  };
  const context = { traceId: "test", userId: "test", projectId: "p", feature: "director" };
  try {
    replies = ["She told me to hand you this.", line];
    const output = await runDirector(input, context);
    assert.equal(requests.length, 2);
    assert.doesNotMatch(requests[0], /word for word, in this order/);
    assert.match(requests[1], /word for word, in this order/);
    assert.ok(output.clips[0].technicalPrompt.includes(line));
    requests.length = 0; replies = ["Wrong.", "Still wrong."];
    await assert.rejects(runDirector(input, context), /spoken words need to be synchronized/);
    assert.equal(requests.length, 2, "it stops after one retry");
  } finally { globalThis.fetch = previousFetch; process.env = saved; }
});

test("another clip's scene is retried once, and the request names the selected clip", async () => {
  const previousFetch = globalThis.fetch, saved = { ...process.env };
  Object.assign(process.env, { CHATGPT_KEY: "test-only", OPENAI_DIRECTOR_SKILL_ID: "skill_test", OPENAI_DIRECTOR_SKILL_VERSION: "1" });
  const prompt = scene => `integrated_multimodal_description: [Shot 1] ${scene}\n\noverall_soundscape: Wind.\n\nnon_diegetic_music: N/A`;
  const briefs = ["A fisherman mends a torn net on the pier.", "A goat climbs the chapel roof at noon.", "Two sisters repaint a blue door."];
  const input = { action: "revise", clipId: "c1", references: [], project: { id: "p", title: "Village", story: "A day in a village.",
    style: "Cinematic", ratio: "16:9", referenceIds: [], clips: briefs.map((description, i) => ({ id: `c${i}`, title: `Scene ${i + 1}`, description, duration: 10,
      referenceIds: [], status: "draft", technicalPrompt: prompt(description), endState: "" })) } };
  let replies = [];
  const requests = [];
  globalThis.fetch = async (_url, options) => {
    requests.push(JSON.parse(options.body).input.flatMap(item => item.content).map(part => part.text ?? "").join("\n"));
    const scene = replies.shift();
    return Response.json({ id: `resp_${requests.length}`, model: "test", status: "completed", output: [{ type: "shell_call" },
      { type: "message", content: [{ type: "output_text", text: JSON.stringify({ clips: [{ title: "Scene", description: scene, duration: 10,
        referenceIds: [], suggestedReferences: [], mode: "T2VA", technicalPrompt: prompt(scene), endState: "Done.", continuesPrevious: false }] }) }] }] });
  };
  const context = { traceId: "test", userId: "test", projectId: "p", feature: "director" };
  try {
    replies = [briefs[2], briefs[1]];
    const output = await runDirector(input, context);
    assert.equal(requests.length, 2);
    assert.match(requests[0], /SELECTED CLIP: clip 2 of 3, \{"title":"Scene 2","brief":"A goat climbs the chapel roof at noon\."/);
    assert.doesNotMatch(requests[0], /previous response described another clip/);
    assert.match(requests[1], /previous response described another clip/);
    assert.equal(output.clips[0].description, briefs[1]);
    requests.length = 0; replies = [briefs[2], briefs[0]];
    await assert.rejects(runDirector(input, context), /mixing this clip up with another one/);
    assert.equal(requests.length, 2, "it stops after one retry and never saves the wrong scene");
  } finally { globalThis.fetch = previousFetch; process.env = saved; }
});
