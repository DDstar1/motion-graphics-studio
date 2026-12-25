/**
 * Batch showcase pipeline — generates 5 motion graphics videos for different industries
 * Each: TTS -> Scribe -> Luna plan -> BG audio -> Astra source -> Remotion render
 */
import OpenAI from "openai";
import { writeFileSync, readFileSync, mkdirSync, copyFileSync, existsSync, statSync } from "fs";
import { join } from "path";
import { execSync } from "child_process";

const envText = readFileSync(join(import.meta.dirname, "../.env"), "utf8");
for (const line of envText.split("\n")) {
  const m = line.match(/^([A-Z_][A-Z0-9_]*)\s*=\s*(.*)/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
}

const CHATGPT_KEY = process.env.CHATGPT_KEY;
const ELEVENLABS_KEY = process.env.ELEVENLABS_API_KEY?.trim();
if (!CHATGPT_KEY) throw new Error("Set CHATGPT_KEY");
if (!ELEVENLABS_KEY) throw new Error("Set ELEVENLABS_API_KEY");

const openai = new OpenAI({ apiKey: CHATGPT_KEY });
const BASE = join(import.meta.dirname, "../..");
const VOICE_ID = "JBFqnCBsd6RMkjVDRZzb";

const videos = [
  {
    slug: "amara-kitchen",
    label: "Amara's Kitchen",
    subtitle: "Restaurant ad",
    prompt: `Create a 20-second animated ad for "Amara's Kitchen" — a popular Nigerian restaurant in Lekki serving jollof rice, suya, and local favourites. The tone should be warm, inviting, and mouth-watering. Show the food as the star. Brand colours: deep red and warm cream. End with "Order now on our app" and their tagline "Taste that brings you home."`,
    narration: `Craving something that tastes like home? Amara's Kitchen brings you the boldest jollof rice in Lekki. Smoky suya, pounded yam that melts in your hands, and pepper soup that warms your soul. Fresh ingredients. Real recipes. Ready in minutes. Order now on the Amara's Kitchen app. Taste that brings you home.`,
  },
  {
    slug: "zenith-realty",
    label: "Zenith Realty",
    subtitle: "Real estate promo",
    prompt: `Create a 20-second real estate promo for "Zenith Realty" — a luxury property company showcasing a new estate in Abuja. Modern minimalist style. Show spacious interiors, clean architecture, lush gardens. Brand colours: midnight blue and gold. End with "Book a private viewing — zenithrealty.ng" and "Starting from ₦85M."`,
    narration: `Welcome to The Meridian by Zenith Realty. Five-bedroom smart homes in Abuja's most exclusive neighbourhood. Floor-to-ceiling windows. Italian marble finishes. Private gardens with infinity pools. Solar powered. Fully automated. This is luxury, redefined. Starting from eighty-five million naira. Book your private viewing today at zenithrealty.ng.`,
  },
  {
    slug: "nova-fashion",
    label: "Nova Fashion",
    subtitle: "Clothing drop",
    prompt: `Create a 15-second Instagram Reel for "Nova Fashion" — a trendy Nigerian streetwear brand dropping their new "Lagos After Dark" collection. High energy, urban, youthful. Brand colours: electric blue and black. Fast cuts, bold typography. End with "Shop the drop — novafashion.ng" and "Limited pieces."`,
    narration: `The city never sleeps. And neither does your style. Introducing Lagos After Dark by Nova Fashion. Bold cuts. Statement prints. Made for the streets. This collection is limited — once it's gone, it's gone. Shop the drop now at novafashion.ng. Nova Fashion. Own the night.`,
  },
  {
    slug: "learnhub-app",
    label: "LearnHub",
    subtitle: "EdTech app launch",
    prompt: `Create a 20-second animated explainer for "LearnHub" — a Nigerian EdTech app that helps secondary school students prepare for WAEC and JAMB with AI-powered practice tests. Clean, modern, educational. Brand colours: bright green and white. Show student studying on phone, progress charts rising, celebration. End with "Download LearnHub free — available on Play Store."`,
    narration: `WAEC and JAMB don't have to be scary. LearnHub gives you AI-powered practice tests that adapt to your level. Study at your pace. Track your progress. Get instant explanations for every question. Over fifty thousand students are already preparing smarter. Join them. Download LearnHub free on the Play Store. Your future starts with one tap.`,
  },
  {
    slug: "pulse-fitness",
    label: "Pulse Fitness",
    subtitle: "Event promo",
    prompt: `Create a 15-second high-energy promo for "Pulse Fitness Festival" — a one-day outdoor fitness event in Lagos. Hype, energetic, festival vibes. Brand colours: neon orange and dark grey. Show workouts, music, community. End with "January 18th — Tafawa Balewa Square. Get your tickets at pulsefest.ng."`,
    narration: `Lagos! The biggest fitness event of the year is here. Pulse Fitness Festival. Live workouts. Top trainers. Music. Community. One epic day at Tafawa Balewa Square. January eighteenth. Limited tickets available. Get yours now at pulsefest.ng. Pulse Fitness Festival. Move with Lagos.`,
  },
];

const totalStart = Date.now();

for (let vi = 0; vi < videos.length; vi++) {
  const v = videos[vi];
  const OUT = join(BASE, `scratchpad-${v.slug}`);
  mkdirSync(OUT, { recursive: true });
  console.log(`\n${"=".repeat(60)}`);
  console.log(`VIDEO ${vi + 1}/5: ${v.label} (${v.slug})`);
  console.log(`${"=".repeat(60)}`);

  const videoStart = Date.now();

  // Step 1: TTS
  console.log("\n--- TTS ---");
  const ttsRes = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${VOICE_ID}`, {
    method: "POST",
    headers: { "xi-api-key": ELEVENLABS_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ text: v.narration, model_id: "eleven_multilingual_v2" }),
  });
  if (!ttsRes.ok) throw new Error(`TTS failed for ${v.slug}: ${ttsRes.status}`);
  const ttsBuffer = Buffer.from(await ttsRes.arrayBuffer());
  writeFileSync(join(OUT, "narration.mp3"), ttsBuffer);
  console.log(`TTS: ${(ttsBuffer.length / 1024).toFixed(0)} KB`);

  // Step 2: Scribe
  console.log("--- Scribe ---");
  const formData = new FormData();
  formData.append("file", new Blob([ttsBuffer], { type: "audio/mpeg" }), "narration.mp3");
  formData.append("model_id", "scribe_v2");
  formData.append("timestamps_granularity", "word");
  const scribeRes = await fetch("https://api.elevenlabs.io/v1/speech-to-text", {
    method: "POST",
    headers: { "xi-api-key": ELEVENLABS_KEY },
    body: formData,
  });
  if (!scribeRes.ok) throw new Error(`Scribe failed for ${v.slug}: ${scribeRes.status}`);
  const scribeData = await scribeRes.json();
  const words = scribeData.words
    .filter(w => w.type === "word")
    .map((w, i) => ({ index: i, text: w.text, start: w.start, end: w.end }));
  writeFileSync(join(OUT, "scribe-words.json"), JSON.stringify(words, null, 2));
  console.log(`Scribe: ${words.length} words, ${scribeData.audio_duration_secs?.toFixed(1)}s`);

  // Step 3: Luna plan
  console.log("--- Luna plan ---");
  const lunaRes = await openai.responses.create({
    model: "gpt-5.6-luna", store: false,
    instructions: `Create a polished motion-graphics treatment. Return valid JSON with: title, visualDirection, selectedSkills (from: "explainer-video", "animated-infographic", "lower-thirds", "javascript-animation", "animation-principles"), scenes ({title, intent, startWord, endWord, onScreenText, visual, sceneImagePrompt}), suggestedReferences (empty). Scenes cover contiguous non-overlapping word ranges. Final scene reaches word index ${words.length - 1}.`,
    input: [{ role: "user", content: "Return JSON. " + JSON.stringify({
      userBrief: v.prompt, approvedNarration: v.narration, wordTimings: words,
      attachedReferences: [], generateSceneImages: false,
    }) }],
    text: { format: { type: "json_object" } },
    max_output_tokens: 9000,
  });
  const plan = JSON.parse(lunaRes.output_text);
  writeFileSync(join(OUT, "creative-plan.json"), JSON.stringify(plan, null, 2));
  console.log(`Luna: "${plan.title}", ${plan.scenes?.length} scenes`);

  // Step 4: Background music + SFX
  console.log("--- Background audio ---");
  const narrationDuration = words.at(-1)?.end ?? 20;
  const audioDir = join(OUT, "generated", "public", "assets");
  mkdirSync(audioDir, { recursive: true });

  const musicRes = await fetch("https://api.elevenlabs.io/v1/music", {
    method: "POST",
    headers: { "xi-api-key": ELEVENLABS_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({
      prompt: `${(plan.visualDirection || "").slice(0, 200)}. Instrumental background for a ${v.subtitle}. ${Math.ceil(narrationDuration)} seconds.`,
      duration_seconds: Math.min(120, Math.max(5, Math.ceil(narrationDuration) + 2)),
      model_id: "music_v1", output_format: "mp3_44100_128", force_instrumental: true,
    }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!musicRes.ok) throw new Error(`Music failed for ${v.slug}: ${musicRes.status}`);
  const musicBytes = Buffer.from(await musicRes.arrayBuffer());
  writeFileSync(join(audioDir, "background-music.mp3"), musicBytes);
  console.log(`Music: ${(musicBytes.length / 1024).toFixed(0)} KB`);

  const sfxPaths = [];
  for (let i = 1; i < Math.min(plan.scenes?.length ?? 0, 5); i++) {
    const scene = plan.scenes[i];
    try {
      const sfxRes = await fetch("https://api.elevenlabs.io/v1/sound-generation", {
        method: "POST",
        headers: { "xi-api-key": ELEVENLABS_KEY, "Content-Type": "application/json" },
        body: JSON.stringify({ text: `${scene.intent?.slice(0, 80)}. Short cinematic transition.`, duration_seconds: 1.5 }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!sfxRes.ok) continue;
      const sfxBytes = Buffer.from(await sfxRes.arrayBuffer());
      writeFileSync(join(audioDir, `sfx-${i}.mp3`), sfxBytes);
      sfxPaths.push({ sceneIndex: i, file: `assets/sfx-${i}.mp3` });
    } catch {}
  }
  console.log(`SFX: ${sfxPaths.length} effects`);

  // Step 5: Astra source
  console.log("--- Astra source ---");
  const durationSeconds = Math.max(1, Math.ceil(words.at(-1)?.end ?? 1));
  const bgGuidance = `\n\nBackground audio: music at staticFile("assets/background-music.mp3") as <Audio> volume={0.12}. ${sfxPaths.length > 0 ? `SFX: ${sfxPaths.map(s => `staticFile("${s.file}") scene ${s.sceneIndex}`).join(", ")} at volume={0.4}, ~45 frames each.` : ""} Import Audio from "remotion".`;

  const astraRes = await openai.responses.create({
    model: "gpt-6.3-astra", store: false,
    instructions: `You are the Remotion motion graphics director. Generate a complete Remotion composition.\n\nNo scene images. Create rich backgrounds in code: gradients, geometric patterns, inline SVGs, animated shapes. Use the brand identity from the brief.${bgGuidance}\n\nReturn {files:[{path,content}]}. Required: src/index.ts, src/Root.tsx. Use React + Remotion 4.0.550. <Audio> for narration + music. Timing from word timestamps. Motion composition: 1080x1920, 30fps, calculateMetadata from inputProps.durationInFrames. Compilable TypeScript, no markdown.`,
    input: [{ role: "user", content: "Return JSON. " + JSON.stringify({
      brief: v.prompt, narration: v.narration, wordTimings: words, approvedPlan: plan,
      requestedRevision: "", previousGeneratedSource: null, attachedReferences: [], sceneImages: [],
      backgroundAudioFiles: { music: "assets/background-music.mp3", sfx: sfxPaths },
      renderingContract: { fps: 30, width: 1080, height: 1920, durationSeconds,
        audioFile: "assets/narration.m4a", imageFiles: [],
        rootProps: ["words", "scenes", "narrationFile", "references", "durationInFrames"] },
    }) }],
    text: { format: { type: "json_object" } },
    max_output_tokens: 18000,
  });
  const source = JSON.parse(astraRes.output_text);
  for (const file of source.files ?? []) {
    const fp = join(OUT, "generated", file.path);
    mkdirSync(join(fp, ".."), { recursive: true });
    writeFileSync(fp, file.content);
  }
  console.log(`Astra: ${source.files?.length} files`);

  // Step 6: Render
  console.log("--- Remotion render ---");
  const genDir = join(OUT, "generated");
  copyFileSync(join(OUT, "narration.mp3"), join(audioDir, "narration.m4a"));

  writeFileSync(join(genDir, "package.json"), JSON.stringify({
    name: `${v.slug}-motion`, version: "1.0.0", type: "module",
    dependencies: { remotion: "4.0.550", "@remotion/cli": "4.0.550", "@remotion/media-utils": "4.0.550", react: "^19.0.0", "react-dom": "^19.0.0" },
    devDependencies: { typescript: "^5.5.0" },
  }, null, 2));
  writeFileSync(join(genDir, "tsconfig.json"), JSON.stringify({
    compilerOptions: { target: "ES2022", module: "ES2022", moduleResolution: "bundler", jsx: "react-jsx", strict: true, outDir: "dist", rootDir: "src", esModuleInterop: true, skipLibCheck: true },
    include: ["src/**/*"],
  }, null, 2));
  writeFileSync(join(genDir, "remotion.config.ts"), `import { Config } from "@remotion/cli/config";\nConfig.setVideoImageFormat("jpeg");\n`);
  writeFileSync(join(genDir, "props.json"), JSON.stringify({
    words, scenes: plan.scenes, narrationFile: "assets/narration.m4a", references: [], durationInFrames: durationSeconds * 30,
  }));

  console.log("Installing deps...");
  execSync("npm install --prefer-offline 2>&1", { cwd: genDir, stdio: "inherit", timeout: 120_000 });

  const outputPath = join(OUT, `${v.slug}.mp4`);
  try {
    execSync(
      `npx remotion render src/index.ts Motion "${outputPath}" --props=props.json --width=1080 --height=1920 --fps=30 --codec=h264 --browser-executable="C:/Program Files/Google/Chrome/Application/chrome.exe" 2>&1`,
      { cwd: genDir, stdio: "inherit", timeout: 600_000 },
    );
    const size = statSync(outputPath).size;
    console.log(`\nRENDERED: ${v.label} -> ${(size / 1024 / 1024).toFixed(1)} MB (${((Date.now() - videoStart) / 1000).toFixed(0)}s total)`);
  } catch (e) {
    console.error(`RENDER FAILED for ${v.slug}: ${e.message}`);
  }
}

console.log(`\n${"=".repeat(60)}`);
console.log(`ALL DONE — total time: ${((Date.now() - totalStart) / 1000 / 60).toFixed(1)} minutes`);
console.log(`${"=".repeat(60)}`);
