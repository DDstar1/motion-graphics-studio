/**
 * Full pipeline test: Charlie's Gym explainer video
 * No reference images, no scene images — pure code-driven motion graphics
 * TTS -> Scribe -> Luna plan -> Astra source
 */
import OpenAI from "openai";
import { writeFileSync, mkdirSync } from "fs";
import { join } from "path";

const CHATGPT_KEY = process.env.CHATGPT_KEY;
const ELEVENLABS_API_KEY = process.env.ELEVENLABS_API_KEY?.trim();
if (!CHATGPT_KEY) throw new Error("Set CHATGPT_KEY");
if (!ELEVENLABS_API_KEY) throw new Error("Set ELEVENLABS_API_KEY");

const openai = new OpenAI({ apiKey: CHATGPT_KEY });
const OUT = join(import.meta.dirname, "..", "..", "scratchpad-charlies-gym");
mkdirSync(OUT, { recursive: true });

const PROMPT = `Create a 15-second explainer video for Charlie's Gym — a neighbourhood fitness centre. Style: energetic, motivational, warm community vibe. Show why people should join: expert trainers, modern equipment, group classes, friendly atmosphere. End with location and a "First week free" offer. Colours: bold orange and charcoal. Tone: upbeat and welcoming.`;

const NARRATION = "Tired of crowded gyms that feel like a factory? At Charlie's Gym, fitness is personal. Expert trainers who know your name, classes that actually challenge you, and a community that keeps you coming back. First week free. Charlie's Gym, 14 Oak Street. Your best shape starts here.";

// Step 1: TTS
console.log("\n=== STEP 1: TTS ===");
const ttsStart = Date.now();
const ttsRes = await fetch("https://api.elevenlabs.io/v1/text-to-speech/JBFqnCBsd6RMkjVDRZzb", {
  method: "POST",
  headers: { "xi-api-key": ELEVENLABS_API_KEY, "Content-Type": "application/json" },
  body: JSON.stringify({ text: NARRATION, model_id: "eleven_multilingual_v2" }),
});
if (!ttsRes.ok) throw new Error(`TTS failed: ${ttsRes.status} ${await ttsRes.text()}`);
const ttsBuffer = Buffer.from(await ttsRes.arrayBuffer());
writeFileSync(join(OUT, "narration.mp3"), ttsBuffer);
console.log(`TTS done: ${ttsBuffer.length} bytes (${((Date.now() - ttsStart) / 1000).toFixed(1)}s)`);

// Step 2: Scribe
console.log("\n=== STEP 2: Scribe transcription ===");
const scribeStart = Date.now();
const formData = new FormData();
formData.append("file", new Blob([ttsBuffer], { type: "audio/mpeg" }), "narration.mp3");
formData.append("model_id", "scribe_v2");
formData.append("timestamps_granularity", "word");
const scribeRes = await fetch("https://api.elevenlabs.io/v1/speech-to-text", {
  method: "POST",
  headers: { "xi-api-key": ELEVENLABS_API_KEY },
  body: formData,
});
if (!scribeRes.ok) throw new Error(`Scribe failed: ${scribeRes.status} ${await scribeRes.text()}`);
const scribeData = await scribeRes.json();
const words = scribeData.words
  .filter(w => w.type === "word")
  .map((w, i) => ({ index: i, text: w.text, start: w.start, end: w.end }));
console.log(`Scribe done: ${words.length} words, ${scribeData.audio_duration_secs?.toFixed(1)}s audio (${((Date.now() - scribeStart) / 1000).toFixed(1)}s)`);
writeFileSync(join(OUT, "scribe-words.json"), JSON.stringify(words, null, 2));

// Step 3: Luna creative plan (no scene images, no references)
console.log("\n=== STEP 3: Luna creative plan ===");
const lunaStart = Date.now();
const lunaRes = await openai.responses.create({
  model: "gpt-5.6-luna",
  store: false,
  instructions: `Create a polished motion-graphics treatment for the brief and narration. You must return valid JSON with: title, visualDirection, selectedSkills (array of skill IDs from: "explainer-video", "animated-infographic", "chart-animation", "talking-head-b-roll", "lower-thirds", "repo-launch-video", "javascript-animation", "animation-principles"), scenes (array of {title, intent, startWord, endWord, onScreenText, visual}), and suggestedReferences (empty array — the user chose not to use reference images). Each scene covers a contiguous non-overlapping word range. startWord/endWord are 0-based indices into the word list. The final scene must reach the last word (index ${words.length - 1}). Group words into meaningful visual beats. No sceneImagePrompt — the user is not generating scene images. The visuals will be entirely code-driven: gradients, geometric patterns, inline SVGs, animated shapes, and kinetic typography.`,
  input: [{ role: "user", content: "Return JSON. " + JSON.stringify({
    userBrief: PROMPT,
    approvedNarration: NARRATION,
    wordTimings: words,
    attachedReferences: [],
    generateSceneImages: false,
  }) }],
  text: { format: { type: "json_object" } },
  max_output_tokens: 9000,
});
const plan = JSON.parse(lunaRes.output_text);
writeFileSync(join(OUT, "creative-plan.json"), JSON.stringify(plan, null, 2));
console.log(`Luna done: "${plan.title}", ${plan.scenes?.length} scenes, skills: [${plan.selectedSkills?.join(", ")}] (${((Date.now() - lunaStart) / 1000).toFixed(1)}s)`);
for (const s of plan.scenes ?? []) {
  console.log(`  Scene [${s.startWord}-${s.endWord}]: ${s.title}`);
}

// Step 4: Astra source generation (NO scene images — pure code visuals)
console.log("\n=== STEP 4: Astra source generation ===");
const astraStart = Date.now();
const durationSeconds = Math.max(1, Math.ceil(words.at(-1)?.end ?? 1));
const astraRes = await openai.responses.create({
  model: "gpt-6.3-astra",
  store: false,
  instructions: `You are the Remotion motion graphics director. Generate a complete, deterministic Remotion composition from the supplied brief, approved plan, and exact narration timings.

NO SCENE IMAGES are available. You must create ALL visuals entirely in code:
- Use bold gradients, geometric shapes, and animated patterns as backgrounds
- Create inline SVG icons (dumbbells, hearts, running figures, stars, location pins)
- Use kinetic typography with word-by-word reveals synced to narration timestamps
- Add smooth transitions between scenes (wipes, fades, scale transforms)
- Use the brand colours: bold orange (#FF6B2C) and charcoal (#2D2D2D) with white (#FFFFFF) text
- Create visual energy with pulsing shapes, rotating elements, and motion trails
- Add depth with layered semi-transparent geometric overlays

You must return valid JSON: {files:[{path,content}]}. Required files: src/index.ts and src/Root.tsx; optionally add more src/*.tsx, src/*.ts, src/*.css. Never return package.json, lockfiles, shell scripts, HTML. Use only React and Remotion 4.0.550 exports. Use <Audio> for narration. Derive all timing from word timestamps. Root composition: name Motion, registerRoot in src/index.ts, width 1080, height 1920, fps 30, calculateMetadata from inputProps.durationInFrames.`,
  input: [{ role: "user", content: "Return JSON. " + JSON.stringify({
    brief: PROMPT,
    narration: NARRATION,
    wordTimings: words,
    approvedPlan: plan,
    requestedRevision: "Initial generation",
    sceneImages: [],
    renderingContract: {
      fps: 30, width: 1080, height: 1920,
      durationSeconds,
      audioFile: "assets/narration.m4a",
      imageFiles: [],
      rootProps: ["words", "scenes", "narrationFile", "references", "durationInFrames"],
    },
  }) }],
  text: { format: { type: "json_object" } },
  max_output_tokens: 18000,
});
const source = JSON.parse(astraRes.output_text);
const srcDir = join(OUT, "generated", "src");
mkdirSync(srcDir, { recursive: true });
for (const file of source.files ?? []) {
  const filePath = join(OUT, "generated", file.path);
  mkdirSync(join(filePath, ".."), { recursive: true });
  writeFileSync(filePath, file.content);
  console.log(`  ${file.path} (${(Buffer.byteLength(file.content) / 1024).toFixed(1)} KB)`);
}
console.log(`Astra done: ${source.files?.length} files (${((Date.now() - astraStart) / 1000).toFixed(1)}s)`);

console.log("\n=== PIPELINE COMPLETE ===");
console.log(`Output directory: ${OUT}`);
console.log(`Total pipeline time: ${((Date.now() - ttsStart) / 1000).toFixed(1)}s`);
