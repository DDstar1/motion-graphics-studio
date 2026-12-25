import OpenAI from "openai";
import fs from "fs";
import path from "path";
import sharp from "sharp";

const scratchdir = "C:/Users/USER/AppData/Local/Temp/claude/s/968999009580/scratchpad/freshbite-test";
const imgdir = path.join(scratchdir, "scene-images");
fs.mkdirSync(imgdir, { recursive: true });

const dotenv = fs.readFileSync("C:/Users/USER/Desktop/Projects/comfyui-h3-extender-multitenant/frontend/.env", "utf8");
const apiKey = dotenv.match(/CHATGPT_KEY\s*=\s*(.+)/)?.[1]?.trim();
if (!apiKey) throw new Error("No CHATGPT_KEY");

const client = new OpenAI({ apiKey, timeout: 90_000 });
const plan = JSON.parse(fs.readFileSync(path.join(scratchdir, "creative-plan.json"), "utf8"));

console.log(`Generating ${plan.scenes.length} scene images with gpt-image-2.5-flare...`);
const t0 = Date.now();

const CONCURRENCY = 3;
const results = [];

for (let i = 0; i < plan.scenes.length; i += CONCURRENCY) {
  const batch = plan.scenes.slice(i, i + CONCURRENCY);
  console.log(`  Batch ${Math.floor(i/CONCURRENCY)+1}: scenes ${i+1}-${i+batch.length}...`);
  const batchResults = await Promise.all(batch.map(async (scene, batchIdx) => {
    const sceneIndex = i + batchIdx;
    const bt = Date.now();
    const image = await client.images.generate({
      model: "gpt-image-2.5-flare",
      prompt: scene.sceneImagePrompt,
      n: 1,
      size: "1536x1024",
      quality: "medium",
    });
    const imgData = image.data?.[0];
    if (!imgData) throw new Error(`Scene ${sceneIndex + 1} failed`);

    let rawBytes;
    if (imgData.b64_json) {
      rawBytes = Buffer.from(imgData.b64_json, "base64");
    } else if (imgData.url) {
      const dl = await fetch(imgData.url, { signal: AbortSignal.timeout(30_000) });
      rawBytes = Buffer.from(await dl.arrayBuffer());
    } else {
      throw new Error(`Scene ${sceneIndex + 1} no data`);
    }

    // Save original
    fs.writeFileSync(path.join(imgdir, `scene-${sceneIndex}-original.png`), rawBytes);

    // Resize to 1080x1920 cover (like the pipeline would)
    const optimized = await sharp(rawBytes, { failOn: "none" })
      .resize({ width: 1080, height: 1920, fit: "cover" })
      .webp({ quality: 85, effort: 4 })
      .toBuffer();
    fs.writeFileSync(path.join(imgdir, `scene-${sceneIndex}.webp`), optimized);

    const elapsed = ((Date.now() - bt) / 1000).toFixed(1);
    console.log(`    Scene ${sceneIndex + 1}: ${elapsed}s, ${(rawBytes.length/1024).toFixed(0)}KB raw -> ${(optimized.length/1024).toFixed(0)}KB webp`);

    return {
      sceneIndex,
      title: scene.title,
      usage: image.usage,
    };
  }));
  results.push(...batchResults);
}

const totalElapsed = ((Date.now() - t0) / 1000).toFixed(1);
console.log(`\nAll ${results.length} scene images generated in ${totalElapsed}s`);

// Calculate cost
let totalInput = 0, totalOutput = 0;
for (const r of results) {
  if (r.usage) {
    totalInput += (r.usage.input_tokens_details?.text_tokens ?? 0) + (r.usage.input_tokens_details?.image_tokens ?? 0);
    totalOutput += r.usage.output_tokens ?? 0;
  }
}
// gpt-image-2.5-flare rates: $2/M input, $8/M output (text), $2/M input (image)
const costEstimate = (totalInput * 2 + totalOutput * 8) / 1_000_000;
console.log(`Total tokens: ${totalInput} input, ${totalOutput} output`);
console.log(`Estimated cost: $${costEstimate.toFixed(4)}`);

fs.writeFileSync(path.join(scratchdir, "scene-image-results.json"), JSON.stringify(results, null, 2));
console.log("\nDone! Scene images saved to:", imgdir);
