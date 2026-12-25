import "server-only";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import ffmpeg from "ffmpeg-static";
import { downloadMediaBounded, signedMediaUrl, uploadMediaOnce, videoSize } from "./video-storage.ts";
import type { NarrationAudio } from "../narration-workflow.ts";

const exec = promisify(execFile);

/** Decoder-bounded previews cannot spill into the next word when browser events stall. */
export async function trimNarrationPreview(source: Uint8Array, start: number, duration: number) {
  if (!ffmpeg || !source.length || source.length > 25 * 1024 * 1024
    || !Number.isFinite(start) || start < 0 || !Number.isFinite(duration) || duration <= 0 || duration > 15)
    throw new Error("Narration preview is unavailable.");
  const directory = await mkdtemp(join(tmpdir(), "clipweave-narration-preview-"));
  try {
    await writeFile(join(directory, "source.m4a"), source);
    await exec(ffmpeg, ["-hide_banner", "-loglevel", "error", "-nostdin", "-y",
      "-protocol_whitelist", "file,pipe", "-i", "source.m4a", "-map", "0:a:0", "-vn",
      "-af", `atrim=start=${start}:end=${start + duration},asetpts=PTS-STARTPTS`,
      "-ac", "2", "-ar", "48000", "-c:a", "aac", "-b:a", "128k", "-threads", "1",
      "-movflags", "+faststart", "section.m4a"],
    { cwd: directory, timeout: 45000, maxBuffer: 1024 * 1024, windowsHide: true });
    return await readFile(join(directory, "section.m4a"));
  } finally { await rm(directory, { recursive: true, force: true }); }
}

/** Call only after validating ownership and the approved source placement. Never buys TTS. */
export async function narrationPreview(owner: string, source: string, audio: NarrationAudio) {
  const root = `r2:audio/background-sounds/${owner}/${audio.soundId}/`;
  if (!source.startsWith(root) || source.includes("..")) throw new Error("Invalid narration source.");
  const hash = createHash("sha256").update(JSON.stringify([source, audio.sourceOffset, audio.duration])).digest("hex");
  const path = `${root}previews-v1/${hash}.m4a`;
  try { if (!(await videoSize(path))) throw new Error("Empty narration preview."); }
  catch (error) {
    if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode !== 404) throw error;
    const bytes = await trimNarrationPreview(await downloadMediaBounded(source, 25 * 1024 * 1024), audio.sourceOffset, audio.duration);
    await uploadMediaOnce(path, bytes, "audio/mp4");
  }
  return { audioUrl: await signedMediaUrl(path), playbackOffset: 0 };
}
