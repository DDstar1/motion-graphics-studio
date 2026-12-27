import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import ffmpeg from "ffmpeg-static";
import { MAX_BACKGROUND_SOUND_BYTES, MAX_BACKGROUND_SOUND_DURATION } from "../background-sounds.ts";
export { MAX_BACKGROUND_SOUND_BYTES, MAX_BACKGROUND_SOUND_DURATION } from "../background-sounds.ts";

const exec = promisify(execFile);
const formats = "mp3,wav,mov,mp4,m4a,3gp,3g2,mj2,ogg,flac,matroska,webm,aac";

/** Decode the complete bounded input, producing one predictable, immutable audio asset. */
export async function normalizeBackgroundAudio(source: Uint8Array) {
  if (!source.byteLength || source.byteLength > MAX_BACKGROUND_SOUND_BYTES)
    throw new Error("Choose an audio file up to 25 MB.");
  if (!ffmpeg) throw new Error("Sound processing is temporarily unavailable.");
  const directory = await mkdtemp(join(tmpdir(), "clipweave-sound-"));
  try {
    await writeFile(join(directory, "source.bin"), source);
    await exec(ffmpeg, ["-hide_banner", "-loglevel", "error", "-nostdin", "-y",
      "-protocol_whitelist", "file,pipe", "-format_whitelist", formats, "-i", "source.bin",
      "-map", "0:a:0", "-vn", "-t", "600.1", "-ac", "2", "-ar", "48000",
      "-c:a", "aac", "-b:a", "128k", "-threads", "1", "-movflags", "+faststart", "sound.m4a"],
    { cwd: directory, timeout: 90000, maxBuffer: 1024 * 1024, windowsHide: true });
    const { stderr } = await exec(ffmpeg, ["-hide_banner", "-nostdin", "-i", "sound.m4a", "-t", "0", "-f", "null", "-"],
      { cwd: directory, timeout: 15000, maxBuffer: 1024 * 1024, windowsHide: true });
    const match = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
    const duration = match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) : 0;
    if (duration > MAX_BACKGROUND_SOUND_DURATION + 0.05)
      throw new Error("Background sounds must be 10 minutes or shorter.");
    if (!Number.isFinite(duration) || duration < 0.1)
      throw new Error("Choose a sound at least 0.1 seconds long.");
    return { bytes: await readFile(join(directory, "sound.m4a")), duration: Math.min(duration, MAX_BACKGROUND_SOUND_DURATION) };
  } catch (error) {
    if (error instanceof Error && /^(Background sounds|Choose a sound)/.test(error.message)) throw error;
    throw new Error("This audio file could not be read. Try an MP3, WAV, M4A, OGG or FLAC file.");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** Renderer assets have .mp3 names; transcode bytes rather than relabelling WAV/FLAC. */
export async function normalizeMotionAudio(source: Uint8Array, targetDuration?: number) {
  const normalized = await normalizeBackgroundAudio(source);
  if (targetDuration !== undefined && (!Number.isFinite(targetDuration) || targetDuration < .1 || targetDuration > MAX_BACKGROUND_SOUND_DURATION))
    throw new Error("Invalid background music duration.");
  const directory = await mkdtemp(join(tmpdir(), "weavemotion-mp3-"));
  try {
    await writeFile(join(directory, "source.m4a"), normalized.bytes);
    const duration = targetDuration ?? normalized.duration;
    await exec(ffmpeg!, ["-hide_banner", "-loglevel", "error", "-nostdin", "-y",
      "-protocol_whitelist", "file,pipe", ...(targetDuration && targetDuration > normalized.duration ? ["-stream_loop", "-1"] : []),
      "-i", "source.m4a", "-map", "0:a:0", "-vn", "-t", String(duration), "-ac", "2", "-ar", "48000",
      "-c:a", "libmp3lame", "-b:a", "160k", "-threads", "1", "sound.mp3"],
    { cwd: directory, timeout: 90000, maxBuffer: 1024 * 1024, windowsHide: true });
    const bytes = await readFile(join(directory, "sound.mp3"));
    if (bytes.length > MAX_BACKGROUND_SOUND_BYTES) throw new Error("The generated background audio is too large.");
    const { stderr } = await exec(ffmpeg!, ["-hide_banner", "-nostdin", "-i", "sound.mp3", "-t", "0", "-f", "null", "-"],
      { cwd: directory, timeout: 15000, maxBuffer: 1024 * 1024, windowsHide: true });
    const match = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
    if (!match) throw new Error("The generated background audio duration is unavailable.");
    const measured = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
    return { bytes, duration: measured };
  } finally { await rm(directory, { recursive: true, force: true }); }
}
