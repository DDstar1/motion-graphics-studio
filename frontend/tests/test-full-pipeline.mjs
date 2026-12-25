/**
 * Full Motion Graphics pipeline test — exercises every new feature:
 * 1. ElevenLabs TTS with word timestamps
 * 2. ElevenLabs Scribe v2 transcription of that audio (voiceover upload path)
 * 3. Luna creative plan with sceneImagePrompt
 * 4. Scene image generation (1 image to save cost)
 * 5. Astra source generation with scene images
 */
import OpenAI from "openai";
import { z } from "zod";
import { zodTextFormat } from "openai/helpers/zod";
import fs from "fs";
import path from "path";

const scratchdir = "C:/Users/USER/AppData/Local/Temp/claude/s/968999009580/scratchpad/pipeline-test";
fs.mkdirSync(scratchdir, { recursive: true });

const dotenv = fs.readFileSync("C:/Users/USER/Desktop/Projects/comfyui-h3-extender-multitenant/frontend/.env", "utf8");
const chatgptKey = dotenv.match(/CHATGPT_KEY\s*=\s*(.+)/)?.[1]?.trim();
const elevenKey = dotenv.match(/ELEVENLABS_API_KEY\s*=\s*(.+)/)?.[1]?.trim();
if (!chatgptKey) throw new Error("No CHATGPT_KEY");
if (!elevenKey) throw new Error("No ELEVENLABS_API_KEY");

const oai = new OpenAI({ apiKey: chatgptKey, timeout: 300_000 });
const results = {};

// Short narration to keep costs minimal
const narration = "Lagos is growing fast. Every day, thousands of professionals need healthy food on the go. FreshBite delivers chef-prepared meals in thirty minutes flat.";
const voiceId = "JBFqnCBsd6RMkjVDRZzb";

// ===================== STEP 1: TTS =====================
console.log("\n=== STEP 1: ElevenLabs TTS with word timestamps ===");
const ttsT0 = Date.now();
const ttsRes = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}/with-timestamps`, {
  method: "POST",
  headers: { "xi-api-key": elevenKey, "Content-Type": "application/json" },
  body: JSON.stringify({ text: narration, model_id: "eleven_v4",
    voice_settings: { stability: 0.5, similarity_boost: 0.75, style: 0 } }),
});
if (!ttsRes.ok) {
  const err = await ttsRes.text();
  console.error(`TTS failed ${ttsRes.status}: ${err}`);
  process.exit(1);
}
const ttsData = await ttsRes.json();

// Extract audio
const audioBase64Chunks = [];
let chars = [], charStarts = [], charEnds = [];
for (const chunk of [ttsData].flat()) {
  if (chunk.audio_base64) audioBase64Chunks.push(chunk.audio_base64);
  if (chunk.alignment) {
    chars.push(...chunk.alignment.characters);
    charStarts.push(...chunk.alignment.character_start_times_seconds);
    charEnds.push(...chunk.alignment.character_end_times_seconds);
  }
}
const audioBuffer = Buffer.from(audioBase64Chunks.join(""), "base64");
fs.writeFileSync(path.join(scratchdir, "narration.mp3"), audioBuffer);

// Build word timings from character alignment
const words = [];
let wordStart = -1, wordChars = [], wordFrom = 0;
for (let i = 0; i < chars.length; i++) {
  const ch = chars[i];
  if (ch === " " || ch === "\n" || ch === "\t" || i === chars.length - 1) {
    if (i === chars.length - 1 && ch !== " ") wordChars.push(ch);
    if (wordChars.length > 0) {
      const text = wordChars.join("");
      const start = wordStart >= 0 ? wordStart : charStarts[i];
      const end = charEnds[i === chars.length - 1 && ch !== " " ? i : i - 1];
      words.push({ text, start, end, from: wordFrom, to: wordFrom + text.length });
      wordFrom += text.length + 1;
    }
    wordChars = [];
    wordStart = -1;
  } else {
    if (wordStart < 0) wordStart = charStarts[i];
    wordChars.push(ch);
  }
}

const ttsElapsed = ((Date.now() - ttsT0) / 1000).toFixed(1);
console.log(`TTS: ${ttsElapsed}s, ${words.length} words, ${(audioBuffer.length / 1024).toFixed(0)}KB audio`);
console.log(`Duration: ~${words.at(-1)?.end.toFixed(1)}s`);
fs.writeFileSync(path.join(scratchdir, "word-timings.json"), JSON.stringify(words, null, 2));
results.tts = { elapsed: ttsElapsed, wordCount: words.length, audioKB: (audioBuffer.length / 1024).toFixed(0) };

// ===================== STEP 2: SCRIBE TRANSCRIPTION =====================
console.log("\n=== STEP 2: ElevenLabs Scribe v2 transcription (voiceover upload path) ===");
const scribeT0 = Date.now();
const scribeForm = new FormData();
scribeForm.append("file", new Blob([audioBuffer], { type: "audio/mpeg" }), "voiceover.mp3");
scribeForm.append("model_id", "scribe_v2");
scribeForm.append("timestamps_granularity", "word");

const scribeRes = await fetch("https://api.elevenlabs.io/v1/speech-to-text", {
  method: "POST",
  headers: { "xi-api-key": elevenKey },
  body: scribeForm,
});
if (!scribeRes.ok) {
  const err = await scribeRes.text();
  console.error(`Scribe failed ${scribeRes.status}: ${err}`);
  process.exit(1);
}
const scribeData = await scribeRes.json();
const scribeElapsed = ((Date.now() - scribeT0) / 1000).toFixed(1);

// Map Scribe words to NarrationWord format (same as transcribeVoiceover)
const scribeWords = [];
let scribeCharOffset = 0;
for (const w of scribeData.words || []) {
  if (w.type !== "word") { scribeCharOffset += w.text.length; continue; }
  scribeWords.push({ text: w.text, start: w.start ?? 0, end: w.end ?? w.start ?? 0,
    from: scribeCharOffset, to: scribeCharOffset + w.text.length });
  scribeCharOffset += w.text.length;
  const idx = scribeData.words.indexOf(w);
  const next = scribeData.words[idx + 1];
  if (next?.type === "spacing") scribeCharOffset += next.text.length;
}

console.log(`Scribe: ${scribeElapsed}s, detected "${scribeData.language_code}" language`);
console.log(`Transcription: "${scribeData.text?.slice(0, 100)}..."`);
console.log(`Words: ${scribeWords.length} (TTS had ${words.length})`);
console.log(`Audio duration: ${scribeData.audio_duration_secs?.toFixed(1)}s`);
fs.writeFileSync(path.join(scratchdir, "scribe-result.json"), JSON.stringify(scribeData, null, 2));
fs.writeFileSync(path.join(scratchdir, "scribe-words.json"), JSON.stringify(scribeWords, null, 2));
results.scribe = { elapsed: scribeElapsed, wordCount: scribeWords.length, language: scribeData.language_code,
  duration: scribeData.audio_duration_secs, text: scribeData.text };

// ===================== STEP 3: LUNA CREATIVE PLAN =====================
console.log("\n=== STEP 3: Luna creative plan with sceneImagePrompt ===");
const planT0 = Date.now();

const creativePlanSchema = z.object({
  title: z.string().min(1).max(120),
  visualDirection: z.string().min(1).max(1800),
  selectedSkills: z.array(z.string()).min(1).max(3),
  scenes: z.array(z.object({
    title: z.string().min(1).max(100),
    intent: z.string().min(1).max(500),
    startWord: z.number().int().min(0),
    endWord: z.number().int().min(0),
    onScreenText: z.string().max(180),
    visual: z.string().min(1).max(800),
    sceneImagePrompt: z.string().min(1).max(600),
  }).strict()).min(1).max(18),
  suggestedReferences: z.array(z.object({
    name: z.string().min(1).max(100),
    description: z.string().min(1).max(800),
    category: z.enum(["Character", "Location", "Object"]),
  }).strict()).max(6),
}).strict();

const userBrief = "FreshBite — a healthy meal prep delivery in Lagos. Show busy professionals finding FreshBite and getting chef meals delivered in 30 minutes. Warm, vibrant African colors. Cinematic.";

const planRes = await oai.responses.parse({
  model: "gpt-5.6-luna", store: false,
  instructions: `Create a motion-graphics treatment. Select 1-3 specialist skills from: explainer-video, animated-infographic, chart-animation, talking-head-b-roll, lower-thirds, repo-launch-video, javascript-animation, animation-principles. Do not rewrite or add words. Use word timing indices as master clock. Each scene covers contiguous non-overlapping words; final scene reaches last word. For each scene write a sceneImagePrompt: a cinematic image prompt for gpt-image-2.5-flare as the scene background. Include style, colors, lighting, composition. No text/UI in image prompts. Return title, visualDirection, selectedSkills, scenes, suggestedReferences.`,
  input: [{ role: "user", content: [{ type: "input_text", text: JSON.stringify({
    userBrief, approvedNarration: narration, wordTimings: words, attachedReferences: [] }) }] }],
  text: { format: zodTextFormat(creativePlanSchema, "motion_graphics_plan") },
  max_output_tokens: 6000,
});

if (!planRes.output_parsed) { console.error("Luna failed:", planRes.refusal); process.exit(1); }
const plan = creativePlanSchema.parse(planRes.output_parsed);
const planElapsed = ((Date.now() - planT0) / 1000).toFixed(1);

console.log(`Luna: ${planElapsed}s`);
console.log(`Title: "${plan.title}"`);
console.log(`Skills: ${plan.selectedSkills.join(", ")}`);
console.log(`Scenes: ${plan.scenes.length}`);
for (const [i, s] of plan.scenes.entries()) {
  console.log(`  ${i+1}. "${s.title}" [words ${s.startWord}-${s.endWord}]`);
  console.log(`     Image: ${s.sceneImagePrompt.slice(0, 80)}...`);
}
fs.writeFileSync(path.join(scratchdir, "creative-plan.json"), JSON.stringify(plan, null, 2));
results.plan = { elapsed: planElapsed, sceneCount: plan.scenes.length, skills: plan.selectedSkills, usage: planRes.usage };

// ===================== STEP 4: SCENE IMAGE (just 1 to save cost) =====================
console.log("\n=== STEP 4: Scene image generation (1 sample) ===");
const imgT0 = Date.now();
const imgRes = await oai.images.generate({
  model: "gpt-image-2.5-flare",
  prompt: plan.scenes[0].sceneImagePrompt,
  n: 1, size: "1536x1024", quality: "medium",
});
const imgData = imgRes.data?.[0];
if (!imgData) { console.error("Image generation failed"); process.exit(1); }
let imgBytes;
if (imgData.b64_json) imgBytes = Buffer.from(imgData.b64_json, "base64");
else if (imgData.url) imgBytes = Buffer.from(await (await fetch(imgData.url)).arrayBuffer());
else { console.error("No image data"); process.exit(1); }
fs.writeFileSync(path.join(scratchdir, "scene-0-sample.png"), imgBytes);
const imgElapsed = ((Date.now() - imgT0) / 1000).toFixed(1);
console.log(`Image: ${imgElapsed}s, ${(imgBytes.length/1024).toFixed(0)}KB`);
console.log(`Usage: ${JSON.stringify(imgRes.usage)}`);
results.sceneImage = { elapsed: imgElapsed, sizeKB: (imgBytes.length/1024).toFixed(0), usage: imgRes.usage };

// ===================== STEP 5: ASTRA SOURCE GENERATION =====================
console.log("\n=== STEP 5: Astra source generation ===");
const srcT0 = Date.now();

const sourceFilesSchema = z.object({
  files: z.array(z.object({ path: z.string().min(1).max(160), content: z.string().max(50000) }).strict()).min(2).max(20),
}).strict();

const durationSecs = Math.max(1, Math.ceil(words.at(-1)?.end ?? 1));
const sceneImages = plan.scenes.map((s, i) => ({ sceneIndex: i, assetPath: `assets/scene-${i}.webp` }));

const srcRes = await oai.responses.parse({
  model: "gpt-6.3-astra", store: false,
  instructions: `You are the Remotion motion graphics director. Generate a complete, deterministic Remotion composition from the supplied brief, approved plan, exact narration timings, and scene background images.\n\nScene images: use staticFile("assets/scene-N.webp") as the full-bleed background for scene N. Layer text, shapes, and animations on top. Apply cinematic camera movements: subtle Ken Burns zoom, slow pan. Add vignettes, gradient overlays for text legibility.\n\nReturn source files only as JSON {files:[{path,content}]}. Required files are src/index.ts and src/Root.tsx. Use only React and Remotion 4.0.550 exports. Import images/audio via staticFile. Use <Audio> for narration. Derive all timing from word timestamps. No timers, random values, Date.now. Root composition: Motion, registerRoot in src/index.ts, width 1080, height 1920, fps 30, calculateMetadata from inputProps.durationInFrames. Return compilable TypeScript/JSX without markdown fences.`,
  input: [{ role: "user", content: [{ type: "input_text", text: JSON.stringify({
    brief: userBrief, narration, wordTimings: words, approvedPlan: plan,
    requestedRevision: "Initial generation", previousGeneratedSource: null,
    attachedReferences: [], sceneImages,
    renderingContract: { fps: 30, width: 1080, height: 1920, durationSeconds: durationSecs,
      audioFile: "assets/narration.m4a", imageFiles: sceneImages.map(s => s.assetPath) },
  }) }] }],
  text: { format: zodTextFormat(sourceFilesSchema, "remotion_source_files") },
  max_output_tokens: 18000,
});

if (!srcRes.output_parsed) { console.error("Astra failed:", srcRes.refusal); process.exit(1); }
const source = sourceFilesSchema.parse(srcRes.output_parsed);
const srcElapsed = ((Date.now() - srcT0) / 1000).toFixed(1);

console.log(`Astra: ${srcElapsed}s`);
let totalBytes = 0;
for (const f of source.files) {
  const size = Buffer.byteLength(f.content);
  totalBytes += size;
  const ok = /^src\/[A-Za-z0-9_./-]+\.(?:tsx?|css)$/.test(f.path);
  console.log(`  ${ok ? "OK" : "BAD"} ${f.path} (${size} bytes)`);
}
console.log(`Total source: ${totalBytes} bytes`);
fs.writeFileSync(path.join(scratchdir, "source-files.json"), JSON.stringify(source, null, 2));

// Write individual files
for (const f of source.files) {
  const outPath = path.join(scratchdir, "generated", f.path);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, f.content);
}
results.source = { elapsed: srcElapsed, fileCount: source.files.length, totalBytes, usage: srcRes.usage };

// ===================== SUMMARY =====================
console.log("\n" + "=".repeat(60));
console.log("PIPELINE TEST RESULTS");
console.log("=".repeat(60));
console.log(`1. TTS:          ${results.tts.elapsed}s — ${results.tts.wordCount} words, ${results.tts.audioKB}KB`);
console.log(`2. Scribe:       ${results.scribe.elapsed}s — ${results.scribe.wordCount} words detected, "${results.scribe.language}" language`);
console.log(`3. Luna plan:    ${results.plan.elapsed}s — ${results.plan.sceneCount} scenes, skills: ${results.plan.skills.join(", ")}`);
console.log(`4. Scene image:  ${results.sceneImage.elapsed}s — ${results.sceneImage.sizeKB}KB`);
console.log(`5. Astra source: ${results.source.elapsed}s — ${results.source.fileCount} files, ${results.source.totalBytes} bytes`);
console.log("\nScribe vs TTS word comparison:");
console.log(`  TTS words:    ${words.length}`);
console.log(`  Scribe words: ${scribeWords.length}`);
const matchCount = Math.min(words.length, scribeWords.length);
let matches = 0;
for (let i = 0; i < matchCount; i++) {
  if (words[i].text.toLowerCase() === scribeWords[i].text.toLowerCase()) matches++;
}
console.log(`  Matching:     ${matches}/${matchCount} (${(matches/matchCount*100).toFixed(0)}%)`);
console.log(`\nAll artifacts saved to: ${scratchdir}`);
fs.writeFileSync(path.join(scratchdir, "results-summary.json"), JSON.stringify(results, null, 2));
