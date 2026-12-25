/**
 * Full pipeline test: Tradologie promo ad
 * TTS -> Luna plan -> Scene images -> Astra source
 */
import OpenAI from "openai";
import { writeFileSync, mkdirSync } from "fs";
import { join } from "path";

const CHATGPT_KEY = process.env.CHATGPT_KEY;
const ELEVENLABS_API_KEY = process.env.ELEVENLABS_API_KEY?.trim();
if (!CHATGPT_KEY) throw new Error("Set CHATGPT_KEY");
if (!ELEVENLABS_API_KEY) throw new Error("Set ELEVENLABS_API_KEY");

const openai = new OpenAI({ apiKey: CHATGPT_KEY });
const OUT = join(import.meta.dirname, "..", "..", "scratchpad-tradologie");
mkdirSync(OUT, { recursive: true });

const PROMPT = `Create a promotional video ad for Tradologie.com — a global digital trade hub app. Style: fast-paced, punchy corporate ad like a YouTube Shorts promo. Show a frustrated businessman juggling multiple apps, then the relief of switching to Tradologie. End with a download CTA.`;

const NARRATION = "Still managing your export business like this? Delays, missed deals, or zero control. Switch to Tradologie app. Find buyers, negotiate live, or close deals anytime. Download now and grow globally.";

// Step 1: TTS via ElevenLabs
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

// Step 2: Transcribe with Scribe for word timings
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

// Step 3: Luna creative plan
console.log("\n=== STEP 3: Luna creative plan ===");
const lunaStart = Date.now();
const lunaRes = await openai.responses.create({
  model: "gpt-5.6-luna",
  store: false,
  instructions: `Create a polished motion-graphics treatment for the brief and narration. You must return valid JSON with: title, visualDirection, selectedSkills (array of skill IDs from: "explainer-video", "animated-infographic", "chart-animation", "talking-head-b-roll", "lower-thirds", "repo-launch-video", "javascript-animation", "animation-principles"), scenes (array of {title, intent, startWord, endWord, onScreenText, visual, sceneImagePrompt}), and suggestedReferences (array of {name, description, category}). Each scene covers a contiguous non-overlapping word range. startWord/endWord are 0-based indices into the word list. The final scene must reach the last word (index ${words.length - 1}). Group words into meaningful visual beats. For sceneImagePrompt: write a standalone cinematic image prompt for gpt-image-2.5-flare — style, colors, lighting, composition, subject. No text or UI in image prompts. Aim for cinematic, high-production imagery.`,
  input: [{ role: "user", content: "Return JSON. " + JSON.stringify({
    userBrief: PROMPT,
    approvedNarration: NARRATION,
    wordTimings: words,
    attachedReferences: [],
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

// Step 4: Scene images
console.log("\n=== STEP 4: Scene images ===");
const imgStart = Date.now();
const sceneImages = [];
for (let i = 0; i < plan.scenes.length; i++) {
  const scene = plan.scenes[i];
  console.log(`  Generating scene ${i + 1}/${plan.scenes.length}: ${scene.title}...`);
  const imgRes = await openai.images.generate({
    model: "gpt-image-2.5-flare",
    prompt: scene.sceneImagePrompt,
    n: 1,
    size: "1536x1024",
    quality: "medium",
  });
  const imgData = imgRes.data?.[0];
  if (!imgData?.b64_json) { console.log(`  Scene ${i + 1} failed, skipping`); continue; }
  const imgBytes = Buffer.from(imgData.b64_json, "base64");
  const imgPath = join(OUT, `scene-${i}.png`);
  writeFileSync(imgPath, imgBytes);
  sceneImages.push({ sceneIndex: i, assetPath: `assets/scene-${i}.webp` });
  console.log(`  Scene ${i + 1} done: ${(imgBytes.length / 1024).toFixed(0)} KB`);
}
console.log(`All scene images done (${((Date.now() - imgStart) / 1000).toFixed(1)}s)`);

// Step 5: Astra source generation
console.log("\n=== STEP 5: Astra source generation ===");
const astraStart = Date.now();
const durationSeconds = Math.max(1, Math.ceil(words.at(-1)?.end ?? 1));
const astraRes = await openai.responses.create({
  model: "gpt-6.3-astra",
  store: false,
  instructions: `You are the Remotion motion graphics director. Generate a complete, deterministic Remotion composition from the supplied brief, approved plan, exact narration timings, and scene images.

Scene images: each scene has a pre-generated cinematic background image (see sceneImages in input). Use staticFile("assets/scene-N.webp") as the full-bleed background for scene N. Layer text, shapes, and animations on top. Apply cinematic camera movements: subtle Ken Burns zoom, slow pan, parallax depth. Add visual polish: vignettes, gradient overlays for text legibility, glow effects, light flares, smooth cross-fades between scenes. The scene images ARE the visual foundation — build the motion graphics on top of them, not beside them.

You must return valid JSON: {files:[{path,content}]}. Required files: src/index.ts and src/Root.tsx; optionally add more src/*.tsx, src/*.ts, src/*.css. Never return package.json, lockfiles, shell scripts, HTML. Use only React and Remotion 4.0.550 exports. Import images via staticFile. Use <Audio> for narration. Derive all timing from word timestamps. Root composition: name Motion, registerRoot in src/index.ts, width 1080, height 1920, fps 30, calculateMetadata from inputProps.durationInFrames.`,
  input: [{ role: "user", content: "Return JSON. " + JSON.stringify({
    brief: PROMPT,
    narration: NARRATION,
    wordTimings: words,
    approvedPlan: plan,
    requestedRevision: "Initial generation",
    sceneImages: sceneImages,
    renderingContract: {
      fps: 30, width: 1080, height: 1920,
      durationSeconds,
      audioFile: "assets/narration.m4a",
      imageFiles: sceneImages.map(si => si.assetPath),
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
