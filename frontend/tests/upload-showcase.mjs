import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { readFileSync } from "fs";
import { join } from "path";

// Load .env
const envText = readFileSync("C:/Users/USER/Desktop/Projects/comfyui-h3-extender-multitenant/frontend/.env", "utf8");
const env = {};
for (const line of envText.split("\n")) {
  const m = line.match(/^([A-Z_][A-Z0-9_]*)\s*=\s*(.*)/);
  if (m) env[m[1]] = m[2].trim();
}

const client = new S3Client({
  endpoint: env.CLOUDFLARE_S3_API_ENDPOINT,
  region: "auto",
  forcePathStyle: true,
  credentials: {
    accessKeyId: env.CLOUDFLARE_ACCESS_KEY_ID,
    secretAccessKey: env.CLOUDFLARE_SECRET_ACCESS_KEY,
  },
});
const bucket = env.CLOUDFLARE_R2_BUCKET;

const BASE = "C:/Users/USER/Desktop/Projects/comfyui-h3-extender-multitenant";

const showcaseVideos = [
  { file: join(BASE, "scratchpad-charlies-gym/charlies-gym-audio.mp4"), key: "videos/showcase/charlies-gym.mp4", label: "Charlie's Gym" },
  { file: join(BASE, "scratchpad-tradologie/tradologie-promo.mp4"), key: "videos/showcase/tradologie-promo.mp4", label: "Tradologie" },
  { file: join(BASE, "scratchpad-glowup/glowup-skincare-ad.mp4"), key: "videos/showcase/glowup-skincare.mp4", label: "GlowUp Skincare" },
];

for (const { file, key, label } of showcaseVideos) {
  console.log(`Uploading ${label}...`);
  const bytes = readFileSync(file);
  await client.send(new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    Body: bytes,
    ContentType: "video/mp4",
    CacheControl: "public, max-age=86400",
  }));
  console.log(`  ${label}: ${(bytes.length / 1024 / 1024).toFixed(1)} MB -> ${key}`);
}

const publicBase = env.NEXT_PUBLIC_VIDEO_R2_PUBLIC_URL;
console.log("\n=== Showcase URLs ===");
for (const { key, label } of showcaseVideos) {
  console.log(`${label}: ${publicBase}/${key}`);
}
console.log("\nDone!");
