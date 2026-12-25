import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import OpenAI from "openai";

// Load .env manually
const envText = readFileSync(join(import.meta.dirname, "../.env"), "utf8");
for (const line of envText.split("\n")) {
  const m = line.match(/^([A-Z_][A-Z0-9_]*)\s*=\s*(.*)/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
}

const SCRATCHPAD = join(import.meta.dirname, "../../scratchpad-charlies-gym");
const plan = JSON.parse(readFileSync(join(SCRATCHPAD, "creative-plan.json"), "utf8"));
const words = JSON.parse(readFileSync(join(SCRATCHPAD, "scribe-words.json"), "utf8"));
const narrationDuration = words.at(-1)?.end ?? 18;

const ELEVENLABS_KEY = process.env.ELEVENLABS_API_KEY?.trim();
if (!ELEVENLABS_KEY) throw new Error("Missing ELEVENLABS_API_KEY");

const audioDir = join(SCRATCHPAD, "generated", "public", "assets");
mkdirSync(audioDir, { recursive: true });

// --- Generate background music ---
console.log("Generating background music...");
const musicPrompt = `${plan.visualDirection.slice(0, 200)}. Instrumental background music bed for a fitness gym motion graphics video. Energetic but spacious, leaving room for voice-over narration. ${Math.ceil(narrationDuration)} seconds.`;
const musicRes = await fetch("https://api.elevenlabs.io/v1/music", {
  method: "POST",
  headers: { "xi-api-key": ELEVENLABS_KEY, "Content-Type": "application/json" },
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
console.log(`  Music: ${(musicBytes.length / 1024).toFixed(0)} KB`);

// --- Generate SFX for scene transitions ---
const sfxPaths = [];
for (let i = 1; i < Math.min(plan.scenes.length, 7); i++) {
  const scene = plan.scenes[i];
  console.log(`Generating SFX for scene ${i}: ${scene.title.slice(0, 40)}...`);
  try {
    const sfxRes = await fetch("https://api.elevenlabs.io/v1/sound-generation", {
      method: "POST",
      headers: { "xi-api-key": ELEVENLABS_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({
        text: `${scene.intent.slice(0, 100)}. Short transition sound effect, cinematic whoosh.`,
        duration_seconds: 1.5,
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!sfxRes.ok) { console.log(`  SFX ${i} failed: HTTP ${sfxRes.status}`); continue; }
    const sfxBytes = Buffer.from(await sfxRes.arrayBuffer());
    writeFileSync(join(audioDir, `sfx-${i}.mp3`), sfxBytes);
    sfxPaths.push({ sceneIndex: i, file: `assets/sfx-${i}.mp3` });
    console.log(`  SFX ${i}: ${(sfxBytes.length / 1024).toFixed(0)} KB`);
  } catch (e) {
    console.log(`  SFX ${i} error: ${e.message}`);
  }
}

// --- Regenerate Remotion source with background audio guidance ---
console.log("\nRegenerating Remotion source with background audio...");
const client = new OpenAI({ apiKey: process.env.CHATGPT_KEY, timeout: 300_000 });

const bgAudioGuidance = `\n\nBackground audio: a background music track is at staticFile("assets/background-music.mp3"). Add it as an <Audio> layer spanning the full composition at volume={0.12}. ${sfxPaths.length > 0 ? `Scene transition SFX: ${sfxPaths.map(s => `staticFile("${s.file}") for scene ${s.sceneIndex}`).join(", ")}. Play each SFX <Audio> at volume={0.4} starting at that scene's first frame, lasting ~45 frames.` : ""} Import Audio from "remotion".`;

const noImagesGuidance = `No scene background images are provided. Create visually rich backgrounds using code: bold gradients, geometric patterns, abstract shapes, color fields, textured surfaces, and inline SVG illustrations. Use bold orange (#FF6B2C) and charcoal (#2D2D2D) as the brand palette. Embed SVG directly in JSX and animate with Remotion's interpolate and spring. Make typography, SVG art, and motion graphics the hero.`;

const response = await client.responses.parse({
  model: "gpt-6.3-astra",
  store: false,
  instructions: `You are the Remotion motion graphics director. Generate a complete, deterministic Remotion composition from the supplied brief, approved plan, exact narration timings.\n\n${noImagesGuidance}${bgAudioGuidance}\n\nReturn source files only as JSON {files:[{path,content}]}. Required files are src/index.ts and src/Root.tsx; optionally add more src/*.tsx. Use only React and Remotion 4.0.550 exports. Import images/audio via staticFile. Use <Audio> for narration AND background audio. Derive timing from word timestamps. Root composition named Motion, registerRoot in src/index.ts, 1080x1920, 30fps, calculateMetadata from inputProps.durationInFrames. Return compilable TypeScript/JSX without markdown fences.`,
  input: [{ role: "user", content: [{ type: "input_text", text: JSON.stringify({
    brief: "Create an energetic explainer video for Charlie's Gym. Brand colours: bold orange (#FF6B2C) and charcoal (#2D2D2D). Fitness, personal training, community feel.",
    narration: words.map(w => w.text).join(" "),
    wordTimings: words,
    approvedPlan: plan,
    requestedRevision: "",
    previousGeneratedSource: null,
    attachedReferences: [],
    sceneImages: [],
    backgroundAudioFiles: { music: "assets/background-music.mp3", sfx: sfxPaths },
    renderingContract: { fps: 30, width: 1080, height: 1920, durationSeconds: Math.ceil(narrationDuration),
      audioFile: "assets/narration.m4a", imageFiles: [], rootProps: ["words", "scenes", "narrationFile", "references", "durationInFrames"] },
  }) }] }],
  text: { format: { type: "json_schema", name: "remotion_source_files", strict: true, schema: {
    type: "object", properties: { files: { type: "array", items: { type: "object",
      properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"], additionalProperties: false } } },
    required: ["files"], additionalProperties: false } } },
  max_output_tokens: 18000,
});

const files = JSON.parse(response.output_text).files;
console.log(`Generated ${files.length} source files:`);
for (const f of files) {
  const outPath = join(SCRATCHPAD, "generated", f.path);
  mkdirSync(join(outPath, ".."), { recursive: true });
  writeFileSync(outPath, f.content);
  console.log(`  ${f.path} (${(Buffer.byteLength(f.content) / 1024).toFixed(1)} KB)`);
}

console.log("\nDone! Ready to render with: npx remotion render ...");
console.log("Background music + SFX files are in the assets folder.");
