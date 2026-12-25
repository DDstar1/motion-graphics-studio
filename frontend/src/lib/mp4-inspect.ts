// Minimal ISO-BMFF (MP4) reader: finds the video track and its length without
// decoding anything. Used to reject render outputs that contain no video.

export type Mp4VideoSummary = {
  /** Duration of the longest video track in seconds, or 0 when there is none. */
  videoSeconds: number;
  /** Number of samples (frames) in that video track. */
  videoFrames: number;
  /** Number of audio tracks, for diagnostics. */
  audioTracks: number;
};

type Box = { type: string; start: number; end: number; body: number };

function boxes(view: DataView, start: number, end: number): Box[] {
  const found: Box[] = [];
  let offset = start;
  while (offset + 8 <= end) {
    let size = view.getUint32(offset);
    const type = String.fromCharCode(view.getUint8(offset + 4), view.getUint8(offset + 5), view.getUint8(offset + 6), view.getUint8(offset + 7));
    let body = offset + 8;
    if (size === 1) {
      if (offset + 16 > end) break;
      size = Number(view.getBigUint64(offset + 8));
      body = offset + 16;
    } else if (size === 0) {
      size = end - offset;
    }
    if (size < body - offset || offset + size > end) break;
    found.push({ type, start: offset, end: offset + size, body });
    offset += size;
  }
  return found;
}

const child = (view: DataView, parent: Box, type: string) => boxes(view, parent.body, parent.end).find(box => box.type === type);

export function inspectMp4(bytes: Uint8Array): Mp4VideoSummary {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const summary: Mp4VideoSummary = { videoSeconds: 0, videoFrames: 0, audioTracks: 0 };
  const moov = boxes(view, 0, bytes.byteLength).find(box => box.type === "moov");
  if (!moov) return summary;
  for (const trak of boxes(view, moov.body, moov.end).filter(box => box.type === "trak")) {
    const mdia = child(view, trak, "mdia");
    if (!mdia) continue;
    const hdlr = child(view, mdia, "hdlr");
    const mdhd = child(view, mdia, "mdhd");
    if (!hdlr || !mdhd || hdlr.body + 12 > hdlr.end) continue;
    const handler = String.fromCharCode(...bytes.subarray(hdlr.body + 8, hdlr.body + 12));
    if (handler === "soun") { summary.audioTracks += 1; continue; }
    if (handler !== "vide") continue;
    const version = view.getUint8(mdhd.body);
    const timescale = version === 1 ? view.getUint32(mdhd.body + 20) : view.getUint32(mdhd.body + 12);
    const duration = version === 1 ? Number(view.getBigUint64(mdhd.body + 24)) : view.getUint32(mdhd.body + 16);
    const stbl = (() => { const minf = child(view, mdia, "minf"); return minf ? child(view, minf, "stbl") : undefined; })();
    const stsz = stbl ? child(view, stbl, "stsz") : undefined;
    const frames = stsz && stsz.body + 12 <= stsz.end ? view.getUint32(stsz.body + 8) : 0;
    const seconds = timescale > 0 ? duration / timescale : 0;
    if (seconds > summary.videoSeconds) { summary.videoSeconds = seconds; summary.videoFrames = frames; }
  }
  return summary;
}

/**
 * Why a delivered render is not a usable clip, or null when it is. A render
 * must contain a video track with frames lasting at least half the planned
 * clip length (and at least one second).
 */
export function renderVideoProblem(summary: Mp4VideoSummary, plannedSeconds: number): string | null {
  if (summary.videoSeconds <= 0 || summary.videoFrames <= 0)
    return "The render finished without any video frames.";
  const minimum = Math.max(1, plannedSeconds * 0.5);
  if (summary.videoSeconds < minimum)
    return `The render produced only ${summary.videoSeconds.toFixed(1)} seconds of video for a ${plannedSeconds}-second clip.`;
  return null;
}
