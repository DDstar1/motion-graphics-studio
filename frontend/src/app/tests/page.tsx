import { existsSync } from "node:fs";
import { join } from "node:path";
import { voiceBenchmarks } from "@/lib/voice-benchmark";
import Gallery from "./gallery";

export const metadata = { title: "Voice tests · ClipWeave", robots: { index: false, follow: false } };

export default async function TestsPage() {
  const projects = await voiceBenchmarks();
  const videos = projects.map(project => project.clips.map((_, i) => {
    const path = "/tests/" + project.id + "/" + (i + 1) + ".mp4";
    return existsSync(join(process.cwd(), "public", path)) ? path : null;
  }));
  return <Gallery projects={projects} videos={videos} />;
}
