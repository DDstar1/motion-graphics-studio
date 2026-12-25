import { editedCaptions, subtitleSrt, type Subtitles } from "../subtitles.ts";
import { execFile } from "node:child_process";
import { mkdtemp, writeFile, readFile, rm, copyFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import ffmpeg from "ffmpeg-static";
import { keptRanges, type CutRange } from "../video-edits.ts";
import { normalizeSoundPlacements, type SoundPlacement } from "../background-sounds.ts";

const exec = promisify(execFile);

export type BackgroundAudioInput = { placement: SoundPlacement; bytes: Uint8Array; duration: number };

export async function editVideoFile(source: Uint8Array, removed: CutRange[], backgroundAudio: BackgroundAudioInput[] = [], muteOriginal = false,
  options: { trimTo?: number; copyVideo?: boolean; subtitles?: Subtitles; muteRanges?: CutRange[] } = {}) {
  if (!ffmpeg) throw new Error("Video editing is unavailable on this server.");
  if (source.byteLength > 256 * 1024 * 1024) throw new Error("This video exceeds the 256 MB editing limit.");
  const directory = await mkdtemp(join(tmpdir(), "clipweave-edit-"));
  try {
    await writeFile(join(directory, "original.mp4"), source);
    const { stderr } = await exec(ffmpeg, ["-hide_banner", "-i", "original.mp4", "-map", "0:v:0", "-t", "0", "-f", "null", "-"],
      { cwd: directory, timeout: 15000, maxBuffer: 1024 * 1024 });
    const match = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
    if (!match) throw new Error("The original video duration could not be read.");
    const originalDuration = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
    if (options.trimTo !== undefined) {
      if (!Number.isFinite(options.trimTo) || options.trimTo < .1 || options.trimTo > originalDuration + .05)
        throw new Error("The generated video is shorter than its approved narration.");
      removed = options.trimTo < originalDuration ? [{ start: options.trimTo, end: originalDuration }] : [];
    }
    const kept = keptRanges(removed, originalDuration);
    const hasCaptions = !!options.subtitles?.enabled && options.subtitles.cues.length > 0;
    const copyVideo = !hasCaptions && options.copyVideo && kept.length === 1 && kept[0].start === 0;
    const duration = kept.reduce((sum, range) => sum + range.end - range.start, 0);
    const backgroundSounds = normalizeSoundPlacements(backgroundAudio.map(input => input.placement), duration,
      new Map(backgroundAudio.map(input => [input.placement.soundId.toLowerCase(), input.duration])));
    const audioInputs = new Map<string, number>();
    const inputArguments = ["-protocol_whitelist", "file,pipe", "-i", "original.mp4"];
    let audioBytes = 0;
    for (const input of backgroundAudio) {
      if (audioInputs.has(input.placement.soundId.toLowerCase())) continue;
      audioBytes += input.bytes.byteLength;
      if (!input.bytes.byteLength || input.bytes.byteLength > 25 * 1024 * 1024 || audioBytes > 128 * 1024 * 1024)
        throw new Error("The selected background sounds exceed the audio editing limit.");
      const index = audioInputs.size + 1;
      const filename = `sound-${index}.audio`;
      await writeFile(join(directory, filename), input.bytes);
      audioInputs.set(input.placement.soundId.toLowerCase(), index);
      inputArguments.push("-protocol_whitelist", "file,pipe", "-i", filename);
    }
    const audio = /Audio:/.test(stderr);
    const frameRate = stderr.match(/Video:.*?,\s*(\d+(?:\.\d+)?) fps/)?.[1] ?? "30";
    const filters: string[] = [];
    for (const [i, range] of kept.entries()) {
      if (!copyVideo) filters.push(`[0:v:0]trim=start=${range.start}:end=${range.end},setpts=PTS-STARTPTS[v${i}]`);
      if (audio) {
        const length = range.end - range.start, fade = Math.min(0.01, length / 4);
        // Only soften cut seams. Adding sounds never changes the original track's gain.
        const seamFade = removed.length ? `,afade=t=in:st=0:d=${fade},afade=t=out:st=${length - fade}:d=${fade}` : "";
        const mute = options.muteRanges?.map(({ start, end }) => `volume=0:enable='gte(t,${start})*lt(t,${end})'`).join(",");
        filters.push(`[0:a:0]${mute ? mute + "," : ""}atrim=start=${range.start}:end=${range.end},asetpts=PTS-STARTPTS${seamFade}[a${i}]`);
      }
    }
    if (copyVideo) {
      if (audio) filters.push(kept.map((_, i) => `[a${i}]`).join("") + `concat=n=${kept.length}:v=0:a=1[original-audio]`);
    } else filters.push(kept.map((_, i) => `[v${i}]${audio ? `[a${i}]` : ""}`).join("") + `concat=n=${kept.length}:v=1:a=${audio ? 1 : 0}[v]${audio ? "[original-audio]" : ""}`);
    let outputAudio = audio ? "[original-audio]" : undefined;
    if (backgroundSounds.length) {
      const mixInputs: string[] = [];
      if (audio) {
        filters.push(`[original-audio]${muteOriginal ? "volume=0," : ""}apad=whole_dur=${duration},atrim=duration=${duration}[original-mix-base]`);
        mixInputs.push("[original-mix-base]");
      }
      if (!audio) {
        filters.push(`anullsrc=channel_layout=stereo:sample_rate=48000,atrim=duration=${duration}[silent-audio]`);
        mixInputs.push("[silent-audio]");
      }
      for (const [index, placement] of backgroundSounds.entries()) {
        const soundInput = audioInputs.get(placement.soundId)!;
        const fadeIn = placement.fadeIn ? `,afade=t=in:st=0:d=${placement.fadeIn}` : "";
        const fadeOut = placement.fadeOut ? `,afade=t=out:st=${placement.duration - placement.fadeOut}:d=${placement.fadeOut}` : "";
        filters.push(`[${soundInput}:a:0]atrim=start=${placement.sourceOffset}:duration=${placement.duration},asetpts=PTS-STARTPTS,volume=${placement.volume}${fadeIn}${fadeOut},adelay=${Math.round(placement.start * 1000)}:all=1[background-${index}]`);
        mixInputs.push(`[background-${index}]`);
      }
      // amix normalizes by default, which would turn down narration as tracks enter.
      // Keep unity gain instead. Users control added levels; loud sums can still clip.
      filters.push(`${mixInputs.join("")}amix=inputs=${mixInputs.length}:duration=first:dropout_transition=0:normalize=0,atrim=duration=${duration}[mixed-audio]`);
      outputAudio = "[mixed-audio]";
    }
    if (hasCaptions && options.subtitles) {
      if (options.subtitles.cues.some(c => c.end > originalDuration + .05)) throw new Error("Keep subtitles inside the original video.");
      await copyFile(join(process.cwd(), "src/lib/server/fonts/DejaVuSans.ttf"),join(directory,"DejaVuSans.ttf"));
      await writeFile(join(directory, "captions.srt"), subtitleSrt(editedCaptions(options.subtitles, removed, originalDuration)));
      const alignment = options.subtitles.position === "top" ? 8 : options.subtitles.position === "centre" ? 5 : 2;
      const margin = options.subtitles.position === "bottom" && options.subtitles.portrait ? 58 : 29;
      filters.push(`[v]subtitles=filename=captions.srt:fontsdir=.:force_style='FontName=DejaVu Sans,FontSize=10,Bold=-1,PrimaryColour=&H00FFFFFF,OutlineColour=&H00101010,BorderStyle=1,Outline=2,Shadow=0,Alignment=${alignment},MarginV=${margin},MarginL=18,MarginR=18'[captioned]`);
    }
    await exec(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", ...inputArguments, "-filter_complex", filters.join(";"),
      "-map", copyVideo ? "0:v:0" : hasCaptions ? "[captioned]" : "[v]", ...(outputAudio ? ["-map", outputAudio, "-c:a", "aac", "-b:a", "128k"] : []),
      ...(copyVideo ? ["-c:v", "copy", "-t", String(duration)] : ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-r", frameRate, "-threads", "2"]), "-movflags", "+faststart", "edited.mp4"],
      { cwd: directory, timeout: 210000, maxBuffer: 1024 * 1024, windowsHide: true });
    return { bytes: await readFile(join(directory, "edited.mp4")), originalDuration, duration, backgroundSounds, removed };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
