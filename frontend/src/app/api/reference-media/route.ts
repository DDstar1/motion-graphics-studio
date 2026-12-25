import { requestOrigin } from "@/lib/request-origin";
import sharp from "sharp";
import { z } from "zod";
import { authenticatedClient } from "@/lib/server/render-auth";
import { deleteMedia, downloadVideo, r2MediaPath, publicMediaUrl, uploadMedia } from "@/lib/server/video-storage";

export const runtime = "nodejs";

const imageTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
const audioTypes = new Set(["audio/mpeg", "audio/wav", "audio/x-wav", "audio/mp4", "audio/ogg", "audio/flac"]);
const input = z.object({ kind: z.enum(["image", "voice"]), referenceId: z.string().uuid() });
const MAX_REFERENCE_IMAGE_BYTES = 1024 * 1024;
const REFERENCE_IMAGE_VARIANTS = [
  { side: 2048, quality: 92 },
  { side: 1792, quality: 86 },
  { side: 1536, quality: 80 },
  { side: 1280, quality: 74 },
  { side: 1024, quality: 68 },
];

async function optimizeReferenceImageOnServer(file: File) {
  const original = Buffer.from(await file.arrayBuffer());
  if (original.length <= MAX_REFERENCE_IMAGE_BYTES)
    return { bytes: original, contentType: file.type, extension: file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg" };

  for (const variant of REFERENCE_IMAGE_VARIANTS) {
    const optimized = await sharp(original, { failOn: "none" })
      .rotate()
      .resize({ width: variant.side, height: variant.side, fit: "inside", withoutEnlargement: true })
      .webp({ quality: variant.quality, effort: 4 })
      .toBuffer();
    if (optimized.length <= MAX_REFERENCE_IMAGE_BYTES)
      return { bytes: optimized, contentType: "image/webp", extension: "webp" };
  }

  throw new Error("This image could not be optimized below 1 MB. Please choose a smaller image.");
}

function ownedPath(userId: string, path: string) {
  return path.startsWith(`r2:references/${userId}/`) || path.startsWith(`r2:audio/references/${userId}/`) || path.startsWith(`r2:voice-references/${userId}/`);
}

export async function GET(request: Request) {
  try {
    const { client, user } = await authenticatedClient(request);
    const path = z.string().min(1).max(1024).parse(new URL(request.url).searchParams.get("path"));
    if (!ownedPath(user.id, path)) return Response.json({ error: "Media not found." }, { status: 404 });
    if (new URL(request.url).searchParams.get("download") === "1") {
      const lower = path.toLowerCase();
      const contentType = lower.endsWith(".png") ? "image/png"
        : lower.endsWith(".webp") ? "image/webp"
          : "image/jpeg";
      const bytes = new Uint8Array(await downloadVideo(client, path));
      return new Response(bytes.buffer, {
        headers: { "Content-Type": contentType, "Cache-Control": "private, no-store" },
      });
    }
    return Response.json({ url: await publicMediaUrl(path) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const unauthorized = error instanceof Error && error.message === "AUTH_REQUIRED";
    return Response.json({ error: unauthorized ? "Sign in to view this media." : "Media is unavailable." }, { status: unauthorized ? 401 : 400 });
  }
}

export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") !== requestOrigin(request)) return Response.json({ error: "Same-origin requests required." }, { status: 403 });
    const { user } = await authenticatedClient(request);
    const form = await request.formData();
    const { kind, referenceId } = input.parse({ kind: form.get("kind"), referenceId: form.get("referenceId") });
    const file = form.get("file");
    if (!(file instanceof File)) return Response.json({ error: "Choose a file first." }, { status: 400 });
    const allowed = kind === "image" ? imageTypes : audioTypes;
    const limit = kind === "image" ? 15 * 1024 * 1024 : 12 * 1024 * 1024;
    if (!allowed.has(file.type) || file.size > limit) return Response.json({ error: kind === "image" ? "Choose an image up to 15 MB." : "Choose an audio file up to 12 MB." }, { status: 400 });
    const media = kind === "image"
      ? await optimizeReferenceImageOnServer(file)
      : {
        bytes: new Uint8Array(await file.arrayBuffer()),
        contentType: file.type,
        extension: file.name.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") || "wav",
      };
    const key = kind === "image"
      ? `references/${user.id}/${referenceId}/original.${media.extension}`
      : `audio/references/${user.id}/${referenceId}/voice.${media.extension}`;
    const path = r2MediaPath(key);
    await uploadMedia(path, media.bytes, media.contentType);
    return Response.json({ path, url: await publicMediaUrl(path) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const unauthorized = error instanceof Error && error.message === "AUTH_REQUIRED";
    return Response.json({ error: unauthorized ? "Sign in to upload media." : "Upload failed. Please try again." }, { status: unauthorized ? 401 : 400 });
  }
}

export async function DELETE(request: Request) {
  try {
    if (request.headers.get("origin") !== requestOrigin(request)) return Response.json({ error: "Same-origin requests required." }, { status: 403 });
    const { user } = await authenticatedClient(request);
    const path = z.string().min(1).max(1024).parse(new URL(request.url).searchParams.get("path"));
    if (!ownedPath(user.id, path)) return Response.json({ error: "Media not found." }, { status: 404 });
    await deleteMedia([path]);
    return Response.json({ deleted: true });
  } catch (error) {
    const unauthorized = error instanceof Error && error.message === "AUTH_REQUIRED";
    return Response.json({ error: unauthorized ? "Sign in to remove media." : "Media could not be removed." }, { status: unauthorized ? 401 : 400 });
  }
}