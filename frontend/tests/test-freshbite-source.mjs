import OpenAI from "openai";
import { z } from "zod";
import { zodTextFormat } from "openai/helpers/zod";
import fs from "fs";
import path from "path";

const scratchdir = "C:/Users/USER/AppData/Local/Temp/claude/s/968999009580/scratchpad/freshbite-test";
const dotenv = fs.readFileSync("C:/Users/USER/Desktop/Projects/comfyui-h3-extender-multitenant/frontend/.env", "utf8");
const apiKey = dotenv.match(/CHATGPT_KEY\s*=\s*(.+)/)?.[1]?.trim();
if (!apiKey) throw new Error("No CHATGPT_KEY");

const client = new OpenAI({ apiKey, timeout: 300_000 });
const plan = JSON.parse(fs.readFileSync(path.join(scratchdir, "creative-plan.json"), "utf8"));
const words = JSON.parse(fs.readFileSync(path.join(scratchdir, "word-timings.json"), "utf8"));

const narration = "Every morning, the same question. What am I going to eat today? You rush through traffic, grab whatever is closest, and hope for the best. But your body deserves better. Introducing FreshBite, chef-prepared meals made with fresh, local ingredients, delivered to your office in thirty minutes. Open the app, pick your plate, and get back to what matters. No preservatives. No compromises. Just real food, made for real life. FreshBite. Eat well, live well.";
const brief = "FreshBite — a healthy meal prep delivery service launching in Lagos. Show how busy professionals skip bad fast food, discover FreshBite, and get chef-prepared meals delivered to their office in 30 minutes. Warm, vibrant African colors. Cinematic feel.";

const sceneImages = plan.scenes.map((_, i) => ({ sceneIndex: i, assetPath: `assets/scene-${i}.webp` }));
const sceneImageFiles = plan.scenes.map((_, i) => `assets/scene-${i}.webp`);

const sourceFilesSchema = z.object({
  files: z.array(z.object({ path: z.string().min(1).max(160), content: z.string().max(50000) }).strict()).min(2).max(20),
}).strict();

const skillGuidance = `Selected iart-ai/motion-skills guidance:
- motion-art-direction (Motion art direction): Set a subject-specific visual hierarchy and a small consistent motion vocabulary. Use clear entrance, emphasis, transition, and hold behavior; keep decoration subordinate to the message. Honor any explicit user style request.
- remotion-video (required): Build a deterministic frame-driven Remotion composition. Derive every animated value from the current frame, use the supplied narration timings, keep assets local, and validate representative frames and caption legibility.
- explainer-video (Explainer video): Build the visual story around the spoken idea. Keep one central point per beat, vary pace with purposeful holds and transitions, and avoid turning the video into static slides or captions alone.
- animated-infographic (Animated infographic): Establish hierarchy before animating. Reveal information in reading order, keep one dominant item at a time, and use labels and connectors only where they clarify a relationship.`;

console.log("Calling Astra for Remotion source (this takes ~3-5 min)...");
const t0 = Date.now();

const response = await client.responses.parse({
  model: "gpt-6.3-astra",
  store: false,
  instructions: `You are the Remotion motion graphics director. Generate a complete, deterministic Remotion composition from the supplied brief, approved plan, exact narration timings, attached reference images, and AI-generated scene background images.

${skillGuidance}

Apply only this selected guidance; do not add unrelated treatments. Make a strong static composition before animating it, keep one clear visual hero with supporting motion subordinate, prefer meaningful match cuts over unrelated effects, and check legibility and safe areas throughout. Do not force an infographic treatment unless selected and relevant. The user's explicit style direction takes precedence over generic defaults.

Scene images: each scene has a pre-generated cinematic background image (see sceneImages in input). Use staticFile("assets/scene-N.webp") as the full-bleed background for scene N. Layer text, shapes, and animations on top. Apply cinematic camera movements: subtle Ken Burns zoom, slow pan, parallax depth. Add visual polish: vignettes, gradient overlays for text legibility, glow effects, light flares, smooth cross-fades between scenes. The scene images ARE the visual foundation — build the motion graphics on top of them, not beside them.

For an edit, revise the prior creative direction as requested while keeping voiceover words and timings unchanged. Return source files only as JSON {files:[{path,content}]}. Required files are src/index.ts and src/Root.tsx; optionally add src/*.tsx, src/*.ts and src/*.css. Never return package.json, lockfiles, shell scripts, HTML entrypoints, arbitrary asset bytes, network requests, remote URLs, dynamic imports, environment access, filesystem access, or dependency installs. Use only React and Remotion exports already provided by Remotion 4.0.550. Import images/audio only via staticFile with the exact local asset paths in the rendering contract. Use <Audio> to include the narration, and make every scene/event derive timing from the supplied word timestamps. Do not use timers, random values, Date.now, or nondeterministic animation. The root composition must be named Motion, registerRoot in src/index.ts, width 1080, height 1920, fps 30, and calculateMetadata from inputProps.durationInFrames. Use the reference images as visual constraints and scene images as backgrounds. Avoid external font/network use. Return compilable TypeScript and JSX without markdown fences.`,
  input: [{ role: "user", content: [{ type: "input_text", text: JSON.stringify({
    brief, narration, wordTimings: words,
    approvedPlan: plan, requestedRevision: "",
    previousGeneratedSource: null,
    attachedReferences: [],
    sceneImages,
    renderingContract: {
      fps: 30, width: 1080, height: 1920,
      durationSeconds: Math.max(1, Math.ceil(words.at(-1)?.end ?? 1)),
      audioFile: "assets/narration.m4a",
      imageFiles: [...sceneImageFiles],
      rootProps: ["words", "scenes", "narrationFile", "references", "durationInFrames"],
    },
  }) }] }],
  text: { format: zodTextFormat(sourceFilesSchema, "remotion_source_files") },
  max_output_tokens: 18000,
});

const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
console.log(`Astra responded in ${elapsed}s`);

if (!response.output_parsed) {
  console.error("No parsed output!");
  process.exit(1);
}

const result = sourceFilesSchema.parse(response.output_parsed);
fs.writeFileSync(path.join(scratchdir, "source-files.json"), JSON.stringify(result, null, 2));

console.log(`\nFiles: ${result.files.length}`);
for (const file of result.files) {
  console.log(`  ${file.path}: ${file.content.length} chars`);
}
console.log(`\nUsage: ${JSON.stringify(response.usage)}`);

const inputTokens = response.usage?.input_tokens ?? 0;
const outputTokens = response.usage?.output_tokens ?? 0;
const cost = (inputTokens * 10 + outputTokens * 40) / 1_000_000;
console.log(`Estimated cost: $${cost.toFixed(4)}`);
