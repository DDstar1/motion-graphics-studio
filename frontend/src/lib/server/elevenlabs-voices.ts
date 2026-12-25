import "server-only";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import ffmpeg from "ffmpeg-static";
import { ElevenLabsError } from "../elevenlabs.ts";
import { signedMediaUrl, uploadMedia } from "./video-storage.ts";

export type ElevenVoiceState = { version: 1; voiceId?: string; owned?: boolean; saving?: boolean; operationId?: string; selected?: number; platformVoiceId?: string;
  candidates?: { id: string; path: string }[] };
export function readElevenVoiceState(value: string | null): ElevenVoiceState | null {
  if (!value?.startsWith("elevenlabs:")) return null;
  try { const state = JSON.parse(value.slice(11)); return state.version === 1 ? state : null; } catch { return null; }
}
export function writeElevenVoiceState(state: ElevenVoiceState) { return `elevenlabs:${JSON.stringify(state)}`; }
export async function previewCandidates(state: ElevenVoiceState | null) {
  return Promise.all((state?.candidates ?? []).map(async (candidate, index) => ({ index, audioUrl: await signedMediaUrl(candidate.path) })));
}
export async function storeVoiceSample(id: string, bytes: Uint8Array) {
  if (!ffmpeg || bytes.byteLength > 4 * 1024 * 1024) throw new ElevenLabsError("Choose a voice recording up to 4 MB.");
  const directory = await mkdtemp(join(tmpdir(), "clipweave-eleven-voice-"));
  try {
    await writeFile(join(directory, "source.audio"), bytes);
    await promisify(execFile)(ffmpeg, ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-protocol_whitelist", "file,pipe", "-i", "source.audio", "-t", "10", "-vn", "-ac", "1", "-ar", "24000", "-c:a", "pcm_s16le", "sample.wav"], { cwd: directory, timeout: 20000, maxBuffer: 1024 * 1024 });
    const path = `r2:audio/user/${id}/voice.wav`;
    await uploadMedia(path, await readFile(join(directory, "sample.wav")), "audio/wav");
    return path;
  } catch (error) { if (error instanceof ElevenLabsError) throw error; throw new ElevenLabsError("The voice sample could not be processed. Choose a clear audio recording."); }
  finally { await rm(directory, { recursive: true, force: true }); }
}
