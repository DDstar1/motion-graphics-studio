import "server-only";
import { createHash } from "node:crypto";
import { readMediaJsonVersion, writeMediaJsonVersion } from "./video-storage.ts";

export type NarrationExtraction = { text: string; visuals: string };
export type ExtractionStore = {
  read: (path: string) => Promise<NarrationExtraction | null>;
  /** Create only; false when another request saved first. */
  create: (path: string, value: NarrationExtraction) => Promise<boolean>;
};

const r2Store: ExtractionStore = {
  read: async path => (await readMediaJsonVersion<NarrationExtraction>(path))?.value ?? null,
  create: (path, value) => writeMediaJsonVersion(path, value, null),
};

export function extractionPath(owner: string, projectId: string, story: string) {
  const hash = createHash("sha256").update(story.trim()).digest("hex");
  return `r2:audio/narration-extractions/${owner}/${projectId}/${hash}.json`;
}

function usable(value: NarrationExtraction | null): value is NarrationExtraction {
  return !!value && typeof value.text === "string" && !!value.text.trim() && value.text.length <= 5000
    && typeof value.visuals === "string";
}

/**
 * The AI extraction can return slightly different words on each call. The words the
 * owner approves must be the words that are bought, so one prompt keeps one saved
 * extraction until the prompt text changes.
 */
export async function stableNarrationExtraction(owner: string, projectId: string, story: string,
  extract: () => Promise<NarrationExtraction>, store: ExtractionStore = r2Store): Promise<NarrationExtraction> {
  const path = extractionPath(owner, projectId, story);
  const saved = await store.read(path).catch(() => null);
  if (usable(saved)) return saved;
  const fresh = await extract();
  const created = await store.create(path, { text: fresh.text, visuals: fresh.visuals }).catch(() => true);
  if (created) return fresh;
  // Another request saved its extraction first: use that one so both agree.
  const winner = await store.read(path).catch(() => null);
  return usable(winner) ? winner : fresh;
}
