import { adminClient } from "@/lib/server/admin";
import { sweepVideos } from "@/lib/server/video-cleanup";

export const runtime = "nodejs";
export const maxDuration = 300;

// Replaced videos and old exports are normally deleted as soon as they are
// replaced. This hourly sweep removes anything a failed delete left behind.
// The external scheduler calls every few minutes; the sweep lists the whole
// bucket and queries per project, so run it at most once an hour per process.
const SWEEP_EVERY_MS = 60 * 60 * 1000;
let lastSweep = 0;

export async function GET() {
  if (Date.now() - lastSweep < SWEEP_EVERY_MS) return Response.json({ status: "skipped" });
  lastSweep = Date.now();
  try {
    const removed = await sweepVideos(adminClient());
    if (removed.replaced || removed.exports) console.info("Video cleanup", JSON.stringify(removed));
    return Response.json({ status: "swept", ...removed });
  } catch (error) {
    const message = error instanceof Error ? error.message
      : error && typeof error === "object" && "message" in error ? String(error.message) : "Cleanup failed.";
    lastSweep = 0; // retry on the next call
    console.error("Video cleanup failed", message);
    return Response.json({ error: message }, { status: 500 });
  }
}
