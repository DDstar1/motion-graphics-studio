import "server-only";
import { createHash } from "node:crypto";

import {
  CopyObjectCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { SupabaseClient } from "@supabase/supabase-js";
import { publicVideoForClient } from "../video-links.ts";
import { publicR2MediaUrl } from "../media-links.ts";

export const LEGACY_VIDEO_BUCKET = "comfytr-generated-videos";
const R2_PREFIX = "r2:";
const VIDEO_PREFIX = "videos/";
const VIDEO_MIME = "video/mp4";

function env(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not configured for private video storage.`);
  return value;
}

function config() {
  return {
    endpoint: process.env.VIDEO_R2_ENDPOINT || env("CLOUDFLARE_S3_API_ENDPOINT"),
    accessKeyId: process.env.VIDEO_R2_ACCESS_KEY_ID || env("CLOUDFLARE_ACCESS_KEY_ID"),
    secretAccessKey: process.env.VIDEO_R2_SECRET_ACCESS_KEY || env("CLOUDFLARE_SECRET_ACCESS_KEY"),
    bucket: process.env.VIDEO_R2_BUCKET || env("CLOUDFLARE_R2_BUCKET"),
  };
}

let cachedClient: S3Client | undefined;
function r2() {
  const settings = config();
  cachedClient ??= new S3Client({
    endpoint: settings.endpoint,
    region: "auto",
    forcePathStyle: true,
    credentials: { accessKeyId: settings.accessKeyId, secretAccessKey: settings.secretAccessKey },
  });
  return { client: cachedClient, bucket: settings.bucket };
}

// Distribute reviewed infrastructure code privately; rental workers must not
// need a GitHub credential or rely on repository visibility at boot time.
export async function signedManagedWorkerSource(source: string) {
  const { client, bucket } = r2();
  const sha256 = createHash("sha256").update(source).digest("hex");
  const key = `videos/worker-runtime/${sha256}.py`;
  await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: source,
    ContentType: "text/x-python", CacheControl: "private, max-age=31536000, immutable" }));
  return { sha256, url: await getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 7200 }) };
}

export function isR2Video(path: string) { return path.startsWith(R2_PREFIX); }
export function r2VideoPath(key: string) { return `${R2_PREFIX}${key.startsWith(VIDEO_PREFIX) ? key : VIDEO_PREFIX + key}`; }
export function isR2Media(path: string) { return path.startsWith(R2_PREFIX); }
const MEDIA_PREFIXES = [VIDEO_PREFIX, "references/", "audio/", "voices/", "voice-references/", "motion-graphics/"];
export function r2MediaPath(key: string) {
  if (!MEDIA_PREFIXES.some((prefix) => key.startsWith(prefix)) || key.includes(".."))
    throw new Error("Invalid private media path.");
  return `${R2_PREFIX}${key}`;
}
function r2Key(path: string) {
  if (!isR2Media(path) || !MEDIA_PREFIXES.some((prefix) => path.slice(R2_PREFIX.length).startsWith(prefix)) || path.includes(".."))
    throw new Error("Invalid private media path.");
  return path.slice(R2_PREFIX.length);
}

export function videoObjectKey(path: string) { return isR2Video(path) ? r2Key(path).slice(VIDEO_PREFIX.length) : path; }

export async function signedVideoUpload(key: string) {
  const { client, bucket } = r2();
  return getSignedUrl(client, new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: VIDEO_MIME }), { expiresIn: 6 * 3600 });
}

/** Background sounds use signed reads rather than exposing a public media URL. */
export async function signedMediaUrl(path: string, method: "GET" | "HEAD" = "GET") {
  const { client, bucket } = r2();
  const input = { Bucket: bucket, Key: r2Key(path) };
  return getSignedUrl(client, method === "HEAD" ? new HeadObjectCommand(input) : new GetObjectCommand(input), { expiresIn: 3600 });
}

/** Enforce the limit while streaming, even if an upload changes after HEAD. */
export async function downloadMediaBounded(path: string, maxBytes: number) {
  const { client, bucket } = r2();
  const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: r2Key(path) }));
  if (!object.Body) throw new Error("The uploaded sound is empty.");
  const body = object.Body as AsyncIterable<Uint8Array> & { destroy?: () => void };
  if ((object.ContentLength ?? 0) > maxBytes) {
    body.destroy?.();
    throw new Error("The uploaded sound exceeds the file size limit.");
  }
  const chunks: Uint8Array[] = [];
  let length = 0;
  for await (const chunk of body) {
    length += chunk.byteLength;
    if (length > maxBytes) {
      body.destroy?.();
      throw new Error("The uploaded sound exceeds the file size limit.");
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, length);
}

/** Attachment navigation avoids requiring CORS on the public playback domain. */
export async function signedVideoDownload(path: string, filename: string) {
  const { client, bucket } = r2();
  const safeName = filename.replace(/[^a-z0-9._-]/gi, "-").slice(0, 120);
  return getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: r2Key(path),
    ResponseContentDisposition: `attachment; filename="${safeName}"`, ResponseContentType: VIDEO_MIME }), { expiresIn: 300 });
}

export async function publicVideoUrl(client: SupabaseClient, path: string, filename?: string) {
  return publicVideoForClient(client, path, filename);
}

export async function uploadVideo(path: string, bytes: Uint8Array, mime = VIDEO_MIME) {
  return uploadMedia(path, bytes, mime);
}

export async function uploadMedia(path: string, bytes: Uint8Array, mime: string) {
  const { client, bucket } = r2();
  await client.send(new PutObjectCommand({ Bucket: bucket, Key: r2Key(path), Body: bytes, ContentType: mime }));
}

/** Preserve the first reviewed delivery prompt when two requests race. */
export async function uploadMediaOnce(path: string, bytes: Uint8Array, mime: string) {
  const { client, bucket } = r2();
  try { await client.send(new PutObjectCommand({ Bucket: bucket, Key: r2Key(path), Body: bytes, ContentType: mime, IfNoneMatch: "*" })); }
  catch (error) {
    const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
    if (status !== 412) throw error;
  }
}

/** Durable compare-and-swap for private cross-instance admission state. */
export async function readMediaJsonVersion<T>(path: string): Promise<{ value: T; etag: string } | null> {
  const { client, bucket } = r2();
  try {
    const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: r2Key(path) }));
    if (!object.Body || !object.ETag || (object.ContentLength ?? 0) > 256000) throw new Error("Private state is unavailable.");
    const value = await object.Body.transformToString();
    if (value.length > 256000) throw new Error("Private state is too large.");
    // Some S3 transport proxies mark single-part JSON object ETags weak.
    // Restore the conditional-write token only when it equals the actual body MD5;
    // this is an object-version checksum, never a security/authentication primitive.
    let etag = object.ETag;
    if (etag.startsWith("W/")) {
      const digest = createHash("md5").update(value).digest("hex");
      if (etag.slice(2) !== `"${digest}"`) throw new Error("Private state has an unverifiable version. Retry this operation.");
      etag = etag.slice(2);
    }
    return { value: JSON.parse(value) as T, etag };
  } catch (error) {
    if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return null;
    throw error;
  }
}
export async function writeMediaJsonVersion(path: string, value: unknown, etag: string | null) {
  const { client, bucket } = r2();
  const body = JSON.stringify(value);
  if (body.length > 256000) throw new Error("Private state is too large.");
  try {
    await client.send(new PutObjectCommand({ Bucket: bucket, Key: r2Key(path), Body: body, ContentType: "application/json",
      ...(etag ? { IfMatch: etag } : { IfNoneMatch: "*" }) }));
    return true;
  } catch (error) {
    const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
    if (status === 412 || status === 409) return false;
    throw error;
  }
}

export async function publicMediaUrl(path: string) {
  return publicR2MediaUrl(path);
}

export async function deleteMedia(paths: string[]) {
  const remote = paths.filter(isR2Media);
  if (!remote.length) return;
  const { client, bucket } = r2();
  await client.send(new DeleteObjectsCommand({
    Bucket: bucket,
    Delete: { Objects: remote.map((path) => ({ Key: r2Key(path) })) },
  }));
}

export async function videoSize(path: string) {
  const { client, bucket } = r2();
  const result = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: r2Key(path) }));
  return result.ContentLength ?? 0;
}

/** Enumerate derived previews only inside one owner's sound directory. */
export async function narrationPreviewPaths(owner: string, soundId: string) {
  if (![owner, soundId].every(value => /^[a-f0-9-]{36}$/i.test(value))) throw new Error("Invalid sound preview scope.");
  const { client, bucket } = r2();
  const prefix = `audio/background-sounds/${owner}/${soundId}/previews-v1/`;
  const paths: string[] = [];
  let token: string | undefined;
  do {
    const page = await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }));
    paths.push(...(page.Contents ?? []).flatMap(entry => entry.Key?.startsWith(prefix) ? [`r2:${entry.Key}`] : []));
    token = page.NextContinuationToken;
  } while (token);
  return paths;
}

export async function videoModifiedAt(path: string) {
  const { client, bucket } = r2();
  const result = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: r2Key(path) }));
  return result.LastModified?.getTime() ?? Date.now();
}

export async function downloadVideo(client: SupabaseClient, path: string): Promise<Uint8Array> {
  if (!isR2Video(path)) {
    const { data, error } = await client.storage.from(LEGACY_VIDEO_BUCKET).download(path);
    if (error || !data) throw error ?? new Error("Saved video could not be downloaded.");
    return new Uint8Array(await data.arrayBuffer());
  }
  const { client: storage, bucket } = r2();
  const data = await storage.send(new GetObjectCommand({ Bucket: bucket, Key: r2Key(path) }));
  if (!data.Body) throw new Error("Saved video is empty.");
  return data.Body.transformToByteArray();
}

export async function deleteVideos(client: SupabaseClient, paths: string[]) {
  const legacy = paths.filter((path) => !isR2Video(path));
  const remote = paths.filter(isR2Video);
  if (legacy.length) {
    const { error } = await client.storage.from(LEGACY_VIDEO_BUCKET).remove(legacy);
    if (error) throw error;
  }
  const { client: storage, bucket } = remote.length ? r2() : { client: null, bucket: "" };
  for (let offset = 0; offset < remote.length; offset += 1000) {
    await storage!.send(new DeleteObjectsCommand({
      Bucket: bucket,
      Delete: { Objects: remote.slice(offset, offset + 1000).map((path) => ({ Key: r2Key(path) })) },
    }));
  }
}

export async function listR2VideoPaths(prefix: string) {
  const { client, bucket } = r2();
  const paths: string[] = [];
  let token: string | undefined;
  do {
    const page = await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: VIDEO_PREFIX + prefix, ContinuationToken: token }));
    paths.push(...(page.Contents ?? []).flatMap((entry) => entry.Key ? [r2VideoPath(entry.Key)] : []));
    token = page.NextContinuationToken;
  } while (token);
  return paths;
}

// Queued render payloads (workflow and encoded references) wait here, outside
// the videos/ prefix, until a worker is ready to take the job.
const DISPATCH_PREFIX = "dispatch/";

export async function putRenderPayload(jobId: string, payload: unknown) {
  const { client, bucket } = r2();
  await client.send(new PutObjectCommand({
    Bucket: bucket, Key: `${DISPATCH_PREFIX}${jobId}.json`,
    Body: JSON.stringify(payload), ContentType: "application/json",
  }));
}

export async function getRenderPayload(jobId: string): Promise<Record<string, unknown>> {
  const { client, bucket } = r2();
  const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: `${DISPATCH_PREFIX}${jobId}.json` }));
  return JSON.parse(await object.Body!.transformToString()) as Record<string, unknown>;
}

export async function deleteRenderPayload(jobId: string) {
  const { client, bucket } = r2();
  await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: `${DISPATCH_PREFIX}${jobId}.json` }));
}


/** Delete the same durable R2 context prefix used by the Vast worker. */
export async function deleteR2ChainCache(namespace: string) {
  if (!namespace.trim() || namespace.length > 512) throw new Error("Invalid motion cache namespace.");
  const digest = createHash("sha256").update(namespace.trim()).digest("hex");
  const prefix = `motion-context/v1/${digest}/`;
  const client = new S3Client({ endpoint: env("CLOUDFLARE_S3_API_ENDPOINT"), region: "auto", forcePathStyle: true,
    credentials: { accessKeyId: env("CLOUDFLARE_ACCESS_KEY_ID"), secretAccessKey: env("CLOUDFLARE_SECRET_ACCESS_KEY") } });
  const bucket = env("CLOUDFLARE_R2_BUCKET");
  const keys: string[] = [];
  let token: string | undefined;
  do {
    const page = await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }));
    keys.push(...(page.Contents ?? []).flatMap(entry => entry.Key?.startsWith(prefix) ? [entry.Key] : []));
    token = page.NextContinuationToken;
  } while (token);
  for (let offset = 0; offset < keys.length; offset += 1000) {
    const result = await client.send(new DeleteObjectsCommand({ Bucket: bucket,
      Delete: { Objects: keys.slice(offset, offset + 1000).map(Key => ({ Key })) } }));
    if (result.Errors?.length) throw new Error("Could not remove all project motion cache objects.");
  }
  return keys.length;
}

/** Metadata-only input fencing; media is downloaded directly by the processor. */
export async function processingObject(path: string) {
  const { client, bucket } = r2();
  const key = r2Key(path);
  const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
  if (!head.ETag || !head.ContentLength) throw new Error("Processing source is unavailable.");
  return { key, etag: head.ETag, bytes: head.ContentLength };
}

/** R2 performs the copy; no media bytes or FFmpeg run in the website function. */
export async function copyProcessingOutput(source: string, destination: string, expectedBytes: number) {
  const { client, bucket } = r2();
  const object = await processingObject(source);
  if (object.bytes !== expectedBytes || object.bytes > 256 * 1024 * 1024) throw new Error("Invalid processing result size.");
  await client.send(new CopyObjectCommand({ Bucket: bucket, Key: r2Key(destination),
    CopySource: `${bucket}/${object.key.split("/").map(encodeURIComponent).join("/")}`,
    CopySourceIfMatch: object.etag, MetadataDirective: "COPY" }));
}

/** Enumerate only private ElevenLabs receipt journals for bounded outbox recovery. */
export async function listElevenReceiptPaths(cursor?: string) {
  const { client, bucket } = r2();
  const page = await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: "audio/eleven-receipts/", MaxKeys: 50, ContinuationToken: cursor }));
  return { paths: (page.Contents ?? []).flatMap(item => item.Key && /^audio\/eleven-receipts\/[a-f0-9-]{36}\/[a-f0-9-]{36}\.json$/i.test(item.Key) ? [`r2:${item.Key}`] : []), cursor: page.NextContinuationToken };
}
