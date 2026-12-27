import "server-only";
import { adminClient } from "./admin.ts";
import { elevenAssetId } from "./elevenlabs-id.ts";
import { ownedAudioPath } from "./eleven-receipts.ts";
import { videoSize } from "./video-storage.ts";
const TABLE = "comfyTR_audio_catalogue";
export type CatalogueEntry = { ownerId: string; receiptId?: string; kind: "music" | "sfx"; name: string; brief: string;
  originalPrompt?: string; r2Path: string; duration?: number; mood?: string; genre?: string; tempo?: string;
  instrumental?: boolean; loopSuitable?: boolean; projectId?: string };
export async function catalogueAudio(entry: CatalogueEntry) {
  if (!ownedAudioPath(entry.ownerId, entry.r2Path)) throw new Error("Invalid audio catalogue scope.");
  const { error } = await adminClient().from(TABLE).upsert({ id: elevenAssetId(entry.ownerId, ["audio-catalogue-v1", entry.r2Path]),
    owner_id: entry.ownerId, receipt_id: entry.receiptId ?? null, kind: entry.kind, name: entry.name.slice(0, 100),
    brief: entry.brief.slice(0, 500), original_prompt: entry.originalPrompt ?? null, r2_path: entry.r2Path,
    duration: entry.duration ?? null, mood: entry.mood ?? null, genre: entry.genre ?? null, tempo: entry.tempo ?? null,
    instrumental: entry.instrumental ?? true, loop_suitable: entry.loopSuitable ?? false, project_id: entry.projectId ?? null,
  }, { onConflict: "id", ignoreDuplicates: true });
  if (error) throw error;
}
const stop = new Set("a an the and or for with without from into this that your video motion graphics background instrumental music bed sound sounds effect effects short transition cinematic scene seconds second audio of to in on is as no leave space narration voice over".split(" "));
const normalized = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
function terms(value: string) { return new Set(normalized(value).split(" ").filter(word => word.length > 2 && !stop.has(word) && !/^\d+$/.test(word))); }
export function similarity(request: string, candidate: string) {
  if (normalized(request) === normalized(candidate)) return 1;
  const a = terms(request), b = terms(candidate);
  const shared = [...a].filter(word => b.has(word)).length;
  if (shared < Math.min(2, a.size) || !a.size) return 0;
  return shared / new Set([...a, ...b]).size;
}
async function reusable(owner: string, kind: "music" | "sfx", prompt: string, duration: number) {
  if (!prompt.trim() || !Number.isFinite(duration) || duration <= 0) return null;
  const { data, error } = await adminClient().from(TABLE).select("r2_path,name,brief,original_prompt,duration,mood,genre")
    .eq("owner_id", owner).eq("kind", kind).eq("instrumental", true)
    .gte("duration", kind === "music" ? duration : Math.max(0.1, duration - 0.2))
    .lte("duration", duration + (kind === "music" ? 10 : 0.2)).order("created_at", { ascending: false }).limit(100);
  if (error) throw error;
  const ranked = (data ?? []).map(entry => ({ entry, score: similarity(prompt, `${entry.brief} ${entry.mood ?? ""} ${entry.genre ?? ""}`) }))
    .filter(item => item.score >= 0.4).sort((a, b) => b.score - a.score);
  for (const { entry } of ranked) {
    if (!ownedAudioPath(owner, entry.r2_path)) continue;
    if (await videoSize(entry.r2_path).then(size => size > 0).catch(() => false))
      return { r2Path: entry.r2_path, name: entry.name, brief: entry.brief };
  }
  return null;
}
export const findReusableMusic = (owner: string, duration: number, prompt = "") => reusable(owner, "music", prompt, duration);
export const findReusableSfx = (owner: string, prompt: string, duration = 1.5) => reusable(owner, "sfx", prompt, duration);
