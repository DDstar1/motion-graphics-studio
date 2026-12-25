/**
 * Full pipeline test: GlowUp Skincare — Instagram Reel ad
 * No reference images, no scene images, with background music + SFX
 * TTS -> Scribe -> Luna plan -> Astra source -> BG audio -> Remotion render
 */
import OpenAI from "openai";
import { writeFileSync, readFileSync, mkdirSync, copyFileSync, existsSync } from "fs";
import { join } from "path";
import { execSync } from "child_process";

// Load .env manually
const envText = readFileSync(join(import.meta.dirname, "../.env"), "utf8");
for (const line of envText.split("\n")) {
  const m = line.match(/^([A-Z_][A-Z0-9_]*)\s*=\s*(.*)/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
}

const CHATGPT_KEY = process.env.CHATGPT_KEY;
const ELEVENLABS_API_KEY = process.env.ELEVENLABS_API_KEY?.trim();
if (!CHATGPT_KEY) throw new Error("Set CHATGPT_KEY");
if (!ELEVENLABS_API_KEY) throw new Error("Set ELEVENLABS_API_KEY");

const openai = new OpenAI({ apiKey: CHATGPT_KEY });
const OUT = join(import.meta.dirname, "..", "..", "scratchpad-glowup");
mkdirSync(OUT, { recursive: true });

const PROMPT = `Create a 30-second Instagram Reel ad for "GlowUp Skincare" — a new Nigerian skincare brand launching their Vitamin C serum. The tone should be luxurious but approachable. Start with a hook about dull skin, show the product as the solution, highlight 3 key ingredients (Vitamin C, Hyaluronic Acid, Niacinamide), and end with a launch offer: "Get 20% off your first order — use code GLOW20." The brand colors are gold and deep purple. Make it feel premium like a Fenty Skin ad.`;

const NARRATION = `Is your skin looking dull and tired? Meet your glow-up. GlowUp Skincare's new Vitamin C serum is here. Powered by three powerhouse ingredients: Vitamin C to brighten, Hyaluronic Acid to hydrate, and Niacinamide to smooth and protect. Clinically tested. Dermatologist approved. Ready for your skin. Launch offer: get twenty percent off your first order with code GLOW20. GlowUp Skincare — because your skin deserves to shine.`;

const pipelineStart = Date.now();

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
console.log(`TTS done: ${(ttsBuffer.length / 1024).toFixed(0)} KB (${((Date.now() - ttsStart) / 1000).toFixed(1)}s)`);

// Step 2: Scribe transcription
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
  instructions: `Create a polished motion-graphics treatment for a premium skincare brand ad. Return valid JSON with: title, visualDirection, selectedSkills (array from: "explainer-video", "animated-infographic", "chart-animation", "talking-head-b-roll", "lower-thirds", "repo-launch-video", "javascript-animation", "animation-principles"), scenes (array of {title, intent, startWord, endWord, onScreenText, visual, sceneImagePrompt}), and suggestedReferences (empty array). Each scene covers contiguous non-overlapping word range. startWord/endWord are 0-based indices. Final scene reaches last word (index ${words.length - 1}). Group words into meaningful visual beats. The visuals should feel premium and luxurious — gold and deep purple palette, smooth transitions, elegant typography.`,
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

// Step 4: Background music + SFX
console.log("\n=== STEP 4: Background music + SFX ===");
const narrationDuration = words.at(-1)?.end ?? 25;
const audioDir = join(OUT, "generated", "public", "assets");
mkdirSync(audioDir, { recursive: true });

const musicPrompt = `${(plan.visualDirection || "").slice(0, 200)}. Instrumental background music for a luxury skincare product ad. Elegant, warm, modern R&B-inspired bed with soft keys and gentle bass. ${Math.ceil(narrationDuration)} seconds.`;
const musicStart = Date.now();
const musicRes = await fetch("https://api.elevenlabs.io/v1/music", {
  method: "POST",
  headers: { "xi-api-key": ELEVENLABS_API_KEY, "Content-Type": "application/json" },
  body: JSON.stringify({
    prompt: musicPrompt,
    duration_seconds: Math.min(120, Math.max(5, Math.ceil(narrationDuration) + 2)),
    model_id: "music_v1",
    output_format: "mp3_44100_128",
    force_instrumental: true,
  }),
  signal: AbortSignal.timeout(90_000),
});
if (!musicRes.ok) throw new Error(`Music failed: HTTP ${musicRes.status} ${await musicRes.text()}`);
const musicBytes = Buffer.from(await musicRes.arrayBuffer());
writeFileSync(join(audioDir, "background-music.mp3"), musicBytes);
console.log(`  Music: ${(musicBytes.length / 1024).toFixed(0)} KB (${((Date.now() - musicStart) / 1000).toFixed(1)}s)`);

const sfxPaths = [];
for (let i = 1; i < Math.min(plan.scenes?.length ?? 0, 7); i++) {
  const scene = plan.scenes[i];
  console.log(`  Generating SFX for scene ${i}: ${scene.title?.slice(0, 40)}...`);
  try {
    const sfxRes = await fetch("https://api.elevenlabs.io/v1/sound-generation", {
      method: "POST",
      headers: { "xi-api-key": ELEVENLABS_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({
        text: `${scene.intent?.slice(0, 100)}. Smooth luxury transition sound, soft shimmer.`,
        duration_seconds: 1.5,
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!sfxRes.ok) { console.log(`  SFX ${i} failed: HTTP ${sfxRes.status}`); continue; }
    const sfxBytes = Buffer.from(await sfxRes.arrayBuffer());
    writeFileSync(join(audioDir, `sfx-${i}.mp3`), sfxBytes);
    sfxPaths.push({ sceneIndex: i, file: `assets/sfx-${i}.mp3` });
    console.log(`    SFX ${i}: ${(sfxBytes.length / 1024).toFixed(0)} KB`);
  } catch (e) {
    console.log(`    SFX ${i} error: ${e.message}`);
  }
}
console.log(`Audio done (${((Date.now() - musicStart) / 1000).toFixed(1)}s total)`);

// Step 5: Astra source generation with background audio
console.log("\n=== STEP 5: Astra source generation ===");
const astraStart = Date.now();
const durationSeconds = Math.max(1, Math.ceil(words.at(-1)?.end ?? 1));

const bgAudioGuidance = `\n\nBackground audio: a background music track is at staticFile("assets/background-music.mp3"). Add it as an <Audio> layer spanning the full composition at volume={0.12}. ${sfxPaths.length > 0 ? `Scene transition SFX: ${sfxPaths.map(s => `staticFile("${s.file}") for scene ${s.sceneIndex}`).join(", ")}. Play each SFX <Audio> at volume={0.4} starting at that scene's first frame, lasting ~45 frames.` : ""} Import Audio from "remotion".`;

const noImagesGuidance = `No scene background images are provided. Create visually rich backgrounds using code: bold gradients with gold (#D4A843, #F5D799) and deep purple (#2D1B4E, #4A2D7A, #7B4FA2). Use luxury textures: shimmer effects, radial glows, soft bokeh circles, metallic gradients. Embed SVG directly in JSX (serum bottle outlines, molecular structures for ingredients, sparkle/star icons, skin texture patterns). Animate with Remotion's interpolate and spring. Make the typography elegant and luxurious: thin modern sans-serif feel with generous spacing. Think Fenty Skin or Glossier level polish.`;

const astraRes = await openai.responses.create({
  model: "gpt-6.3-astra",
  store: false,
  instructions: `You are the Remotion motion graphics director. Generate a complete, deterministic Remotion composition for a premium skincare brand ad.

${noImagesGuidance}${bgAudioGuidance}

Return source files only as JSON {files:[{path,content}]}. Required: src/index.ts and src/Root.tsx; optionally add src/*.tsx. Use only React and Remotion 4.0.550 exports. Import audio via staticFile. Use <Audio> for narration AND background audio. Derive timing from word timestamps. Root composition: Motion, registerRoot in src/index.ts, 1080x1920, 30fps, calculateMetadata from inputProps.durationInFrames. Return compilable TypeScript/JSX without markdown fences.`,
  input: [{ role: "user", content: "Return JSON. " + JSON.stringify({
    brief: PROMPT,
    narration: NARRATION,
    wordTimings: words,
    approvedPlan: plan,
    requestedRevision: "",
    previousGeneratedSource: null,
    attachedReferences: [],
    sceneImages: [],
    backgroundAudioFiles: { music: "assets/background-music.mp3", sfx: sfxPaths },
    renderingContract: {
      fps: 30, width: 1080, height: 1920, durationSeconds,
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

// Step 6: Prepare Remotion project and render
console.log("\n=== STEP 6: Remotion render ===");
const genDir = join(OUT, "generated");

// Copy narration as m4a (Remotion expects it)
copyFileSync(join(OUT, "narration.mp3"), join(audioDir, "narration.m4a"));

// Write package.json
writeFileSync(join(genDir, "package.json"), JSON.stringify({
  name: "glowup-motion",
  version: "1.0.0",
  type: "module",
  dependencies: {
    remotion: "4.0.550",
    "@remotion/cli": "4.0.550",
    "@remotion/media-utils": "4.0.550",
    react: "^19.0.0",
    "react-dom": "^19.0.0",
  },
  devDependencies: { typescript: "^5.5.0" },
}, null, 2));

// Write tsconfig.json
writeFileSync(join(genDir, "tsconfig.json"), JSON.stringify({
  compilerOptions: {
    target: "ES2022", module: "ES2022", moduleResolution: "bundler",
    jsx: "react-jsx", strict: true, outDir: "dist", rootDir: "src",
    esModuleInterop: true, skipLibCheck: true,
  },
  include: ["src/**/*"],
}, null, 2));

// Write remotion.config.ts
writeFileSync(join(genDir, "remotion.config.ts"), `import { Config } from "@remotion/cli/config";\nConfig.setVideoImageFormat("jpeg");\n`);

// Write props file
writeFileSync(join(genDir, "props.json"), JSON.stringify({
  words,
  scenes: plan.scenes,
  narrationFile: "assets/narration.m4a",
  references: [],
  durationInFrames: durationSeconds * 30,
}));

// Install deps and render
console.log("Installing dependencies...");
execSync("npm install --prefer-offline 2>&1", { cwd: genDir, stdio: "inherit", timeout: 120_000 });

console.log("Rendering video...");
const renderStart = Date.now();
const outputPath = join(OUT, "glowup-skincare-ad.mp4");
try {
  execSync(
    `npx remotion render src/index.ts Motion "${outputPath}" --props=props.json --width=1080 --height=1920 --fps=30 --codec=h264 --browser-executable="C:/Program Files/Google/Chrome/Application/chrome.exe" 2>&1`,
    { cwd: genDir, stdio: "inherit", timeout: 300_000 }
  );
  console.log(`\nRender done! (${((Date.now() - renderStart) / 1000).toFixed(1)}s)`);
  const { statSync } = await import("fs");
  const stat = statSync(outputPath);
  console.log(`Output: ${outputPath} (${(stat.size / 1024 / 1024).toFixed(1)} MB)`);
} catch (e) {
  console.error("Render failed:", e.message);
}

console.log(`\n=== FULL PIPELINE COMPLETE ===`);
console.log(`Total time: ${((Date.now() - pipelineStart) / 1000).toFixed(1)}s`);
console.log(`Output: ${OUT}`);
