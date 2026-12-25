/**
 * The create-project dialog uses creator-facing names while the database keeps
 * the original `scene`/`idea` values for backwards compatibility.
 */
export type CreativeProjectKind = "narration" | "book_scene" | "original_idea" | "motion_graphics";
export type StoredCreativeProjectKind = "narration" | "scene" | "idea" | "motion_graphics";

export const CREATIVE_PROJECT_KINDS: ReadonlyArray<{
  value: Exclude<CreativeProjectKind, "motion_graphics">;
  label: string;
  promptLabel: string;
  placeholder: string;
}> = [
  {
    value: "book_scene",
    label: "Book scene",
    promptLabel: "Your scene",
    placeholder: "Paste a scene from your book. Describe the place, the people, and what happens…",
  },
  {
    value: "original_idea",
    label: "Original idea",
    promptLabel: "What do you want to create?",
    placeholder: "A little café on Mars. A rain-soaked city at midnight. Tell us what you imagine…",
  },
  {
    value: "narration",
    label: "Narration",
    promptLabel: "Narration prompt",
    placeholder: "Paste your narration, with optional visual directions. We’ll extract the spoken words and plan the scenes…",
  },
];

export function storedProjectKind(kind: CreativeProjectKind): StoredCreativeProjectKind {
  if (kind === "motion_graphics") return "motion_graphics";
  return kind === "book_scene" ? "scene" : kind === "original_idea" ? "idea" : "narration";
}

export function creativeProjectKind(kind: string | null | undefined): CreativeProjectKind {
  if (kind === "motion_graphics") return "motion_graphics";
  if (kind === "narration") return "narration";
  if (kind === "idea" || kind === "original_idea") return "original_idea";
  return "book_scene";
}

export function projectKindLabel(kind: string | null | undefined): string {
  if (kind === "motion_graphics") return "Motion Graphics";
  return CREATIVE_PROJECT_KINDS.find((item) => item.value === creativeProjectKind(kind))?.label ?? "Book scene";
}
