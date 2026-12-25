import type { ReferenceImage } from "./studio-model.ts";

export type ReferenceSuggestion = {
  name: string;
  description: string;
  /** Optional only for suggestions saved before type metadata was introduced. */
  category?: ReferenceImage["category"];
  /** "upload" means the creator must supply the real image (a screenshot of
   * their website or app, a product photo). It is never generated. */
  source?: "generate" | "upload";
  /** Server-owned progress for an automatic suggested-reference attempt. */
  autoStatus?: "pending" | "generating" | "failed";
  /** A safe, actionable message. Provider details remain server-only. */
  autoError?: string;
  /** When the server began creating the image. */
  autoStartedAt?: string;
};

/** Real screens and products must come from the creator; a generated
 * screenshot invents its interface and text. */
export function uploadOnlySuggestion(suggestion: Pick<ReferenceSuggestion, "source">): boolean {
  return suggestion.source === "upload";
}

// An image takes well under a minute. A server restart can leave it unfinished.
const IMAGE_STALLED_MS = 5 * 60_000;
export const IMAGE_STALLED_MESSAGE = "This image stopped before it finished. Try again or upload one manually.";

/** Whether an automatic image is still being made. A stalled one counts as
 * failed, so its buttons work again instead of showing a spinner forever. */
export function suggestionProgress(suggestion: ReferenceSuggestion, now = Date.now()): "working" | "failed" | undefined {
  if (suggestion.autoStatus === "pending") return "working";
  if (suggestion.autoStatus !== "generating") return suggestion.autoStatus;
  return now - Date.parse(suggestion.autoStartedAt ?? "") < IMAGE_STALLED_MS ? "working" : "failed";
}

/** Prefer the Director's explicit type; older saved plans use subject cues. */
export function suggestedReferenceCategory(suggestion?: ReferenceSuggestion): ReferenceImage["category"] {
  if (suggestion?.category) return suggestion.category;
  const subjects: [ReferenceImage["category"], RegExp][] = [
    ["Character", /(?<![\p{L}\p{N}_])(character|woman|man|girl|boy|person|people|couple|companions|narrator|creature|dog|cat|horse)(?![\p{L}\p{N}_])/iu],
    ["Location", /(?<![\p{L}\p{N}_])(location|setting|room|bedroom|apartment|house|home|café|cafe|street|forest|garden|kitchen|office|station|beach|city|village|landscape)(?![\p{L}\p{N}_])/iu],
    ["Object", /(?<![\p{L}\p{N}_])(object|prop|letter|book|key|phone|camera|mug|sword|amulet|necklace|ring|car|vehicle|bottle|bag|box|clock|wristwatch)(?![\p{L}\p{N}_])/iu],
  ];
  // The name identifies the subject more reliably than its scene description.
  // Remove the generated style prefix before inspecting legacy descriptions.
  for (const text of [suggestion?.name ?? "", (suggestion?.description ?? "").replace(/^Visual style:[^\n]*\n/, "")]) {
    const matches = subjects.map(([category, pattern]) => ({ category, index: text.search(pattern) }))
      .filter(match => match.index >= 0).sort((a, b) => a.index - b.index);
    if (matches.length) return matches[0].category;
  }
  return "Character";
}
