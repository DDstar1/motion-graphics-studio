import assert from "node:assert/strict";
import test from "node:test";
import { inspectMp4, renderVideoProblem } from "../src/lib/mp4-inspect.ts";

// Builds a minimal ISO-BMFF file: ftyp + moov with the given tracks.
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const box = (type, ...parts) => { const body = Buffer.concat(parts); return Buffer.concat([u32(body.length + 8), Buffer.from(type, "ascii"), body]); };
const hdlr = (handler) => box("hdlr", u32(0), u32(0), Buffer.from(handler, "ascii"), Buffer.alloc(12), Buffer.from("x\0"));
const mdhd = (timescale, duration) => box("mdhd", u32(0), u32(0), u32(0), u32(timescale), u32(duration), u32(0));
const stsz = (frames) => box("stsz", u32(0), u32(0), u32(frames));
const track = (handler, timescale, duration, frames) =>
  box("trak", box("mdia", mdhd(timescale, duration), hdlr(handler), box("minf", box("stbl", stsz(frames)))));
const mp4 = (...tracks) => Buffer.concat([box("ftyp", Buffer.from("isom"), u32(512)), box("moov", ...tracks), box("mdat", Buffer.alloc(16))]);

test("a normal 10-second render passes", () => {
  const summary = inspectMp4(mp4(track("vide", 12288, 124416, 243), track("soun", 32000, 324000, 317)));
  assert.equal(summary.videoFrames, 243);
  assert.equal(summary.videoSeconds, 10.125);
  assert.equal(summary.audioTracks, 1);
  assert.equal(renderVideoProblem(summary, 10), null);
});

test("an audio-only render is rejected (clip 7b69cb85 on 2026-11-06 was 2,174 bytes, 0.02 s of AAC)", () => {
  const summary = inspectMp4(mp4(track("soun", 32000, 640, 1)));
  assert.equal(summary.videoSeconds, 0);
  assert.match(renderVideoProblem(summary, 10), /without any video frames/);
});

test("a video far shorter than the planned clip is rejected", () => {
  const summary = inspectMp4(mp4(track("vide", 24, 48, 48)));
  assert.match(renderVideoProblem(summary, 10), /only 2\.0 seconds of video for a 10-second clip/);
});

test("a video track with no frames is rejected", () => {
  assert.match(renderVideoProblem(inspectMp4(mp4(track("vide", 24, 240, 0))), 10), /without any video frames/);
});

test("garbage and truncated files report no video instead of throwing", () => {
  assert.equal(inspectMp4(Buffer.from("not an mp4 at all")).videoSeconds, 0);
  assert.equal(inspectMp4(mp4(track("vide", 24, 240, 240)).subarray(0, 40)).videoSeconds, 0);
});
