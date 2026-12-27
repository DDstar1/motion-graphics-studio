import "server-only";
import { adminClient } from "./admin.ts";

const TABLE = "comfyTR_audio_catalogue";

export type CatalogueEntry = {
  ownerId: string;
  receiptId?: string;
  kind: "music" | "sfx";
  name: string;
  brief: string;
  originalPrompt?: string;
  r2Path: string;
  duration?: number;
  mood?: string;
  genre?: string;
  tempo?: string;
  instrumental?: boolean;
  loopSuitable?: boolean;
  projectId?: string;
};

export async function catalogueAudio(entry: CatalogueEntry) {
  const { error } = await adminClient().from(TABLE).insert({
    owner_id: entry.ownerId,
    receipt_id: entry.receiptId ?? null,
    kind: entry.kind,
    name: entry.name.slice(0, 100),
    brief: entry.brief.slice(0, 500),
    original_prompt: entry.originalPrompt ?? null,
    r2_path: entry.r2Path,
    duration: entry.duration ?? null,
    mood: entry.mood ?? null,
    genre: entry.genre ?? null,
    tempo: entry.tempo ?? null,
    instrumental: entry.instrumental ?? true,
    loop_suitable: entry.loopSuitable ?? false,
    project_id: entry.projectId ?? null,
  });
  if (error) console.error("Audio catalogue insert failed", { kind: entry.kind, message: error.message });
}

export async function findReusableMusic(ownerId: string, durationSeconds: number): Promise<{ r2Path: string; name: string; brief: string } | null> {
  const minDuration = Math.max(1, durationSeconds - 5);
  const maxDuration = durationSeconds + 10;
  const { data, error } = await adminClient().from(TABLE)
    .select("r2_path,name,brief")
    .eq("owner_id", ownerId).eq("kind", "music").eq("instrumental", true)
    .gte("duration", minDuration).lte("duration", maxDuration)
    .order("created_at", { ascending: false }).limit(1);
  if (error || !data?.length) return null;
  return { r2Path: data[0].r2_path, name: data[0].name, brief: data[0].brief };
}

export async function findReusableSfx(ownerId: string, prompt: string): Promise<{ r2Path: string } | null> {
  const keywords = prompt.toLowerCase().split(/\s+/).filter(w => w.length > 3).slice(0, 5);
  if (!keywords.length) return null;
  const { data, error } = await adminClient().from(TABLE)
    .select("r2_path,original_prompt")
    .eq("owner_id", ownerId).eq("kind", "sfx")
    .order("created_at", { ascending: false }).limit(20);
  if (error || !data?.length) return null;
  for (const entry of data) {
    const entryPrompt = (entry.original_prompt ?? "").toLowerCase();
    if (keywords.some(kw => entryPrompt.includes(kw))) return { r2Path: entry.r2_path };
  }
  return null;
}
