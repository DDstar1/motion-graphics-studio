import { test } from "node:test";
import assert from "node:assert/strict";
import { alignApprovedNarrationBrief, dialogueMismatch, assignsSpeech, hasUnscriptedVoiceCue, SILENT_SCENE_AUDIO, spokenLines, withoutVoiceCues } from "../src/lib/clip-dialogue.ts";

test("quoted phrases survive combined speech tags and punctuation without accepting changed words", () => {
  const source = 'Mia says, “I notice,” then adds that he usually figures it out. She replies, “Don’t make it weird.”';
  const prompt = '<d>[English] I notice. You usually figure it out.</d> <d>[English] Don’t make it weird.</d>';
  assert.notEqual(dialogueMismatch(source, prompt)?.startsWith("The scene brief's spoken words"), true);
  const compiled = 'Mia says, “I notice. You usually figure it out.” Then she replies, “Don’t make it weird.”';
  assert.equal(dialogueMismatch(compiled, prompt), null);
  assert.ok(dialogueMismatch(source, prompt.replace('I notice.', 'You notice.')));
  assert.ok(dialogueMismatch(compiled, prompt.replace('Don’t', 'Do')));
  assert.ok(dialogueMismatch(compiled, '<d>[English] Don’t make it weird.</d><d>[English] I notice. You usually figure it out.</d>'));
  assert.ok(dialogueMismatch('Mia says, “You are free.”', '<d>[English] You are freedom.</d>'));
});

test("semantic points-out dialogue and gerunds are recognized without treating gestures as speech", () => {
  assert.equal(assignsSpeech("Mia points out that he is already at three."), true);
  assert.equal(assignsSpeech("Mia points out the red stop button silently."), false);
  assert.equal(assignsSpeech("Mia is pointing at the laptop."), false);
  assert.equal(assignsSpeech("Mia holds his gaze before replying, “Don’t make it weird.”"), true);
  assert.ok(dialogueMismatch("Mia holds his gaze before replying, “Don’t make it weird.”", "No speech."));
});

test("nested quotation styles preserve the same spoken words and contractions", () => {
  const brief = '@Mia clarifies, “I said, ‘Don’t touch my snacks.’”';
  assert.equal(assignsSpeech(brief), true);
  assert.equal(dialogueMismatch(brief, '<d>[English] I said, “Don’t touch my snacks.”</d>'), null);
  assert.equal(dialogueMismatch('@Mia clarifies, “I said, "Don’t touch my snacks."”', '<d>[English] I said, ‘Don’t touch my snacks.’</d>'), null);
  assert.ok(dialogueMismatch(brief, '<d>[English] I said, “Do touch my snacks.”</d>'));
  assert.ok(dialogueMismatch(brief, '<d>[English] Don’t touch my snacks.</d>'));
  assert.ok(dialogueMismatch(brief, 'No speech.'));
});

test("rejects hidden dialogue in an applause-only brief", () => {
  assert.ok(dialogueMismatch("Mia sits silently while Kai bows to applause.", "Mia says <d>[English] You had one job.</d>"));
  assert.equal(assignsSpeech("Mia sits silently while Kai bows to applause."), false);
});
test("requires exact speech in both directions", () => {
  const brief = '@Mia says, “You live here. You were free.”';
  assert.equal(dialogueMismatch(brief, '<d>[English] You live here. You were free.</d>'), null);
  assert.ok(dialogueMismatch(brief, '<d>[English] You live here. You are free.</d>'));
  assert.ok(dialogueMismatch(brief, 'No speech.'));
});
test("title lettering is not dialogue and semantic speaking beats are allowed", () => {
  assert.equal(dialogueMismatch('Large lettering reads “FIRST EPISODE.”', 'No dialogue.'), null);
  assert.equal(assignsSpeech("Mia introduces the topic of selfish people."), true);
});

test("recognizes an announcement while preserving supplied words and silent scenes", () => {
  assert.equal(assignsSpeech("He announces himself as a coder and visionary."), true);
  assert.equal(assignsSpeech("Kai announces, but there is no spoken dialogue."), false);
  const brief = 'Kai announces, “I’m a coder and a visionary.”';
  assert.equal(dialogueMismatch(brief, '<d>[English] I’m a coder and a visionary.</d>'), null);
  assert.ok(dialogueMismatch(brief, 'No speech.'));
  assert.ok(dialogueMismatch(brief, '<d>[English] I’m a coder.</d>'));
});

test("recognizes reporting verbs and requires their quoted dialogue unchanged", () => {
  for (const verb of ["admits", "confesses", "declares", "states", "remarks", "responds", "mutters", "murmurs", "exclaims", "boasts", "complains", "warns", "pleads", "quips", "retorts", "insists", "tells", "reply", "replies"]) {
    const brief = `Mia ${verb}, “I invited him because he was available. That was my first mistake.”`;
    assert.equal(assignsSpeech(brief), true, verb);
    assert.equal(dialogueMismatch(brief, '<d>[English] I invited him because he was available. That was my first mistake.</d>'), null, verb);
    assert.ok(dialogueMismatch(brief, 'No speech.'), verb);
    assert.ok(dialogueMismatch(brief, '<d>[English] That was my first mistake.</d>'), verb);
  }
});

test("Director accepts the confessional brief while protecting its exact dialogue", () => {
  const description = 'The reality-show camera cuts to a confessional close-up of @Mia. She admits, “I invited him because he was available. That was my first mistake.”';
  const target = { ...newClip(0), description };
  const input = directorInputSchema.parse({ action: "revise", clipId: target.id,
    project: { ...newProject("Podcast", "A podcast"), clips: [target] }, references: [] });
  const output = { title: "Mia’s First Mistake", description, duration: 10,
    referenceIds: [], mode: "T2VA", continuesPrevious: false, endState: "Mia remains in the confessional close-up.",
    technicalPrompt: "integrated_multimodal_description: Mia admits <d>[English] I invited him because he was available. That was my first mistake.</d>\noverall_soundscape: Room tone.\nnon_diegetic_music: N/A" };
  assert.equal(parseDirectorOutput(JSON.stringify({ clips: [output] }), input).clips.length, 1);
  const changed = { ...output, description: 'Mia says, “I invited him because he was free. That was my first mistake.”',
    technicalPrompt: "integrated_multimodal_description: Mia says <d>[English] I invited him because he was free. That was my first mistake.</d>\noverall_soundscape: Room tone.\nnon_diegetic_music: N/A" };
  assert.throws(() => parseDirectorOutput(JSON.stringify({ clips: [changed] }), input), /spoken words/);
});

import { parseDirectorOutput, directorInputSchema, mergeStoryDialogueRepairs, splitStorySpeech, storyDialogueSyllables } from "../src/lib/director-contract.ts";
import { newProject, newClip } from "../src/lib/studio-model.ts";
test("Director rejects hidden speech and speech imported into a silent source", () => {
  const target = { ...newClip(0), description: "Kai bows while Mia sits motionless. Applause fills the room." };
  const input = directorInputSchema.parse({ action: "revise", clipId: target.id,
    project: { ...newProject("Podcast", "A podcast"), clips: [target] }, references: [] });
  const output = { title: "Applause", description: target.description, duration: 10,
    referenceIds: [], mode: "T2VA", continuesPrevious: false, endState: "Kai stands beside Mia.",
    technicalPrompt: "integrated_multimodal_description: Kai says <d>[English] I added production value.</d>\noverall_soundscape: Applause.\nnon_diegetic_music: N/A" };
  assert.throws(() => parseDirectorOutput(JSON.stringify({ clips: [output] }), input), /synchronized/);
  output.description += ' Kai says, “I added production value.”';
  assert.throws(() => parseDirectorOutput(JSON.stringify({ clips: [output] }), input), /no assigned dialogue/);
});

test('one narration quotation may span consecutive dialogue blocks without changing words',()=>{
 const brief='The narrator says, “You can miss someone. You can choose distance.”';
 assert.equal(dialogueMismatch(brief,'<d>[English] You can miss someone.</d> Pause. <d>[English] You can choose distance.</d>'),null);
 assert.ok(dialogueMismatch(brief,'<d>You can choose distance.</d><d>You can miss someone.</d>'));
 assert.ok(dialogueMismatch(brief,'<d>You can miss someone.</d><d>You should choose distance.</d>'));
});

test('Director restores inline soundscape headings while preserving spoken text',()=>{
 const project={...newProject('Narration','A quiet thought.'),kind:'narration'};
 const input=directorInputSchema.parse({action:'plan',project,references:[]});
 const technicalPrompt='integrated_multimodal_description: A quiet room. Narrator says <d>[English] A quiet thought.</d> overall_soundscape: Rain. non_diegetic_music: Soft piano.';
 const clip={title:'Thought',description:'A room. The narrator says, “A quiet thought.”',duration:10,referenceIds:[],mode:'T2VA',technicalPrompt,endState:'Room stays quiet.',continuesPrevious:false};
 const result=parseDirectorOutput(JSON.stringify({clips:[clip]}),input);
 assert.match(result.clips[0].technicalPrompt,/\n\noverall_soundscape:/);
 assert.match(result.clips[0].technicalPrompt,/\n\nnon_diegetic_music:/);
 assert.match(result.clips[0].technicalPrompt,/<d>\[English\] A quiet thought\.<\/d>/);
});

 test('narrator timing directions still assign quoted speech while the visible character stays silent', () => {
  const brief = 'The off-screen narrator begins promptly at a steady conversational pace with only brief pauses: “If it does not happen the way you wanted.” The traveler stays silent.';
  assert.equal(assignsSpeech(brief), true);
 });

test('approved narration repairs omitted summary speech but never changes technical words or hides contradictory quotes',()=>{
 const prompt='<d>[English] Keep going. You can do this.</d>';
 const brief='A traveller walks toward the sunrise. The narrator offers encouragement.';
 const repaired=alignApprovedNarrationBrief(brief,prompt,'Keep going. You can do this.');
 assert.equal(dialogueMismatch(repaired,prompt),null);assert.ok(repaired.startsWith(brief));
 assert.equal(alignApprovedNarrationBrief(brief,prompt,'Stop now.'),brief);
 const contradictory='The narrator says, “Stop now.”';
 assert.equal(alignApprovedNarrationBrief(contradictory,prompt,'Keep going. You can do this.'),contradictory);
 assert.ok(dialogueMismatch(contradictory,prompt));
 assert.equal(alignApprovedNarrationBrief(repaired,prompt,'Keep going. You can do this.'),repaired);
});

test("a brief that carries its narration in dialogue tags assigns speech", () => {
  // Project dada711f (2026-11-05): linking references to a narration clip failed
  // every retry with "The Director added speech to a scene with no assigned dialogue".
  const brief = "A portrait 9:16 illustrated painting opens on an old path. The off-screen narrator begins promptly at a steady conversational pace, using only brief pauses: <d>[English] Some see endings, I see new beginnings,</d>";
  assert.equal(assignsSpeech(brief), true);
  assert.equal(assignsSpeech("A quiet path at dusk. <d></d>"), false);
});


test("Director plans 13 seconds for the 42-syllable scene and declines overlong dialogue", () => {
  const line = "Look at the numbers with me for ten seconds. The building hasn't had a kitchen remodel since twenty-eighteen. Thirty-three hundred puts you twelve percent above market.";
  const project = { ...newProject("Negotiation", "Two people discuss a lease."), kind: "scene" };
  const input = directorInputSchema.parse({ action: "plan", project, references: [] });
  const fixedAngle = "A steady three-quarter two-shot holds both faces.";
  function clip(speech, duration = 10) {
    return {
      title: "The numbers", description: `${fixedAngle} Devon says, “${speech}”`, duration,
      referenceIds: [], mode: "T2VA", continuesPrevious: false, endState: "Both remain at the table.",
      technicalPrompt: `integrated_multimodal_description: ${fixedAngle} Devon says <d>[English] ${speech}</d>\noverall_soundscape: Room tone.\nnon_diegetic_music: N/A`,
    };
  }
  const plan = clips => parseDirectorOutput(JSON.stringify({ clips }), input);
  const original = clip(line);
  assert.equal(plan([original]).clips[0].duration, 13);
  assert.deepEqual(spokenLines(plan([original]).clips[0].technicalPrompt), [line]);
  assert.equal(plan([clip("Look at the numbers with me.")]).clips[0].duration, 10);
  const max = `${line} You know.`;
  assert.equal(plan([clip(max)]).clips[0].duration, 13);
  assert.throws(() => plan([clip(`${max} Right?`, 15)]), /45 syllables/);
});


test("story timing repair replaces only overflowing clips and preserves dialogue and continuity", () => {
  function clip(speech, endState = "Between lines") {
    return { title: "Negotiation", description: `Devon says, “${speech}”`, duration: 13,
      referenceIds: [], technicalPrompt: `Devon says <d>[English] ${speech}</d>`,
      mode: "T2VA", continuesPrevious: false, endState };
  }
  const first = "Look at the numbers with me for ten seconds. The building hasn't had a kitchen remodel since twenty-eighteen.";
  const second = "Thirty-three hundred puts you twelve percent above market. Do you see it?";
  const overflow = {...clip(`${first} ${second}`, "Devon closes the folder"), continuesPrevious:true};
  const opening = clip("Take a seat.");
  const closing = clip("I agree.");
  const repairs = [{index:1,clips:[clip(first),clip(second)]}];
  const merged = mergeStoryDialogueRepairs([opening,overflow,closing],repairs);
  assert.equal(merged.length,4);
  assert.equal(merged[0],opening);
  assert.equal(merged[3],closing);
  assert.equal(merged[1].continuesPrevious,true);
  assert.equal(merged[2].endState,overflow.endState);
  assert.throws(()=>mergeStoryDialogueRepairs([opening,overflow,closing],[{index:1,clips:[clip(first),clip("Do you see it?")]}]),/exact dialogue/);
  assert.throws(()=>mergeStoryDialogueRepairs([opening,overflow,closing],[]),/cover every/);
});


test("dialogue is divided into exact syllable-budgeted parts before the model repairs the scene", () => {
 const first = "Look at the numbers with me for ten seconds. The building hasn't had a kitchen remodel since twenty-eighteen. Thirty-three hundred puts you twelve percent above market. Do you see it?";
 const second = "I see it.";
 const prompt = `Devon says <d>[English] ${first}</d> Arthur answers <d>[English] ${second}</d>`;
 const parts = splitStorySpeech(prompt);
 assert.ok(parts.length > 1);
 assert.equal(parts.flat().map(line => line.text).join(" "), `${first} ${second}`);
 for (const lines of parts) {
   assert.ok(lines.every(line => line.tagPrefix === "[English] "));
   assert.ok(storyDialogueSyllables(lines.map(line => `<d>${line.tagPrefix}${line.text}</d>`).join(" ")) <= 44);
 }
 const longSentence = Array(46).fill("go").join(" ") + ".";
 assert.deepEqual(splitStorySpeech(`<d>${longSentence}</d>`).flat().map(line => line.text).join(" "), longSentence);
});

test("a visual storyboard can forbid improvized voices even where the action looks like speaking", () => {
  const story = 'Moment 1: The Unhesitating "Yes"\nVideo Prompt:\nAmara nods.\nMoment 2: Escape\nVideo Prompt:\nThe helper leans close, whispering a plan.';
  const input = directorInputSchema.parse({
    action: "plan", project: newProject("Escape", story), references: [],
  });
  const clip = {
    title: "Escape", description: "Amara watches the helper point to the latch.", duration: 10,
    referenceIds: [], mode: "T2VA", continuesPrevious: false, endState: "Amara waits at the gate.",
  };
  const compile = (visual, sound) => parseDirectorOutput(JSON.stringify({ clips: [{
    ...clip, technicalPrompt: `integrated_multimodal_description: ${visual}\noverall_soundscape: ${sound}\nnon_diegetic_music: N/A`,
  }] }), input).clips[0];
  assert.throws(() => compile("The helper whispers silently.", "Soft metallic creak."), /no assigned dialogue/);
  assert.match(compile(clip.description, "A familiar but unintelligible voice carries from the corridor.").technicalPrompt, /a familiar pair of taps at the door/i);
  assert.throws(() => compile(clip.description, "The helper says <d>Wait here.</d>"), /synchronized/);
  assert.match(compile(clip.description, "Soft metallic creak and breathing.").technicalPrompt, /No spoken words, whispers, or narration/);
  const fixed = compile("Tears spill while cold off-camera voices remain indistinct.", "Quiet sobs and indistinct cold voices beyond frame remain audible.");
  assert.match(fixed.technicalPrompt, /a door closes off camera/);
  assert.match(fixed.technicalPrompt, /a door latch clicks beyond the frame/);
  assert.doesNotMatch(fixed.technicalPrompt, /cold voices|off-camera voices/);
});

test("a visual storyboard may contain an explicit scripted line", () => {
  const story = 'Moment 1: Escape\nVideo Prompt:\nThe helper points to the latch.\nHelper (softly): "Wait here."';
  const input = directorInputSchema.parse({ action: "plan", project: newProject("Escape", story), references: [] });
  const clip = {
    title: "Escape", description: 'The helper whispers, "Wait here."', duration: 10,
    referenceIds: [], mode: "T2VA", continuesPrevious: false, endState: "Amara waits at the gate.",
    technicalPrompt: "integrated_multimodal_description: The helper whispers <d>Wait here.</d>\noverall_soundscape: Soft metallic creak.\nnon_diegetic_music: N/A",
  };
  assert.deepEqual(spokenLines(parseDirectorOutput(JSON.stringify({ clips: [clip] }), input).clips[0].technicalPrompt), ["Wait here."]);
});

test("no-speech instructions with a comma before the last item do not count as voice cues", () => {
  assert.equal(hasUnscriptedVoiceCue("No spoken words, whispers, or narration."), false);
  assert.equal(hasUnscriptedVoiceCue("No spoken dialogue, whispers, crowd chatter, background voices, or narration."), false);
  assert.equal(hasUnscriptedVoiceCue("No narration. Off-camera voices are heard."), true);
});

test("a speaking verb inside a quotation does not start a new quotation", () => {
  const brief = 'Damilare lays down three rules: "There are three rules. Never open that door. Never follow me after midnight. Never ask about my past." Kemi asks, "Why are you hiding things from me?" and Damilare ends coldly, "Just obey me."';
  const prompt = 'Damilare speaks: <d>[English] There are three rules. Never open that door. Never follow me after midnight. Never ask about my past.</d> Kemi asks: <d>[English] Why are you hiding things from me?</d> Damilare answers coldly: <d>[English] Just obey me.</d>';
  assert.equal(dialogueMismatch(brief, prompt), null);
  // The quotation after the real speaking verb is still checked word for word.
  assert.ok(dialogueMismatch(brief, prompt.replace("hiding things", "keeping things")));
});

test("sentences that say nobody speaks are silence, not voice cues", () => {
  for (const text of ["Neither Claire nor Devon speaks.", "Claire does not speak.", "Claire doesn’t speak or whisper.", "Nobody speaks.",
    "No one is talking.", "The idea lands through gesture rather than speaking.", "There is no talking, whispering, or narration.",
    "Mouths stay closed, with no mouthing words.", "No dialogue, voices, or voice-over.", "No off-camera voices."])
    assert.equal(hasUnscriptedVoiceCue(text), false, text);
  for (const text of ["Claire speaks softly to Devon.", "Claire does not move, and Devon speaks softly.", "No one moves while Claire whispers.",
    "Neither looks up as Devon talks.", "Claire never looks away and says hello.", "Claire does not speak and whispers instead."])
    assert.equal(hasUnscriptedVoiceCue(text), true, text);
});

test("leftover voice cues become gestures without touching silence instructions or section headings", () => {
  const prompt = `integrated_multimodal_description: [Shot 1] Claire leans in and says: <d>[English] Hello. It is late.</d> Devon speaks softly. Neither looks away.\n\noverall_soundscape: Crowd chatter. ${SILENT_SCENE_AUDIO}\n\nnon_diegetic_music: Piano.`;
  const result = withoutVoiceCues(prompt);
  assert.equal(hasUnscriptedVoiceCue(result), false);
  assert.equal(result, `integrated_multimodal_description: [Shot 1] Claire leans in and gestures. Devon gestures softly. Neither looks away.\n\noverall_soundscape: quiet room tone. ${SILENT_SCENE_AUDIO}\n\nnon_diegetic_music: Piano.`);
  assert.equal(withoutVoiceCues("Neither speaks."), "Neither speaks.");
});
