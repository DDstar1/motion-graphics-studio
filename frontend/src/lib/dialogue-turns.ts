export type DialogueTurn = { speaker: string; start: number; end: number; text: string; unsafe: boolean };

export function dialogueTurns(words: unknown[], duration: number): DialogueTurn[] {
  const turns: DialogueTurn[] = [];
  for (const item of words) {
    if (!item || typeof item !== "object") continue;
    const word = item as Record<string, unknown>;
    if (word.type !== "word" || typeof word.text !== "string" || !word.text.trim() ||
      typeof word.start !== "number" || typeof word.end !== "number" ||
      !Number.isFinite(word.start) || !Number.isFinite(word.end) ||
      word.start < 0 || word.end <= word.start || word.end > duration) continue;
    const speaker = typeof word.speaker_id === "string" ? word.speaker_id : "";
    const last = turns.at(-1);
    if (last && speaker === last.speaker && word.start >= last.start && word.start - last.end < 0.55) {
      last.end = Math.max(last.end, word.end);
      last.text += " " + word.text.trim();
    } else turns.push({ speaker, start: word.start, end: word.end, text: word.text.trim(), unsafe: !speaker });
  }
  for (const [i, turn] of turns.entries()) {
    if (turns.some((other, j) => i !== j && turn.start < other.end && other.start < turn.end)) turn.unsafe = true;
  }
  return turns;
}

export function dialogueTempo(source: number, converted: number) {
  const ratio = converted / source;
  return Number.isFinite(ratio) && ratio >= 0.85 && ratio <= 1.15 ? ratio : null;
}

/** Explicit speaker names can seed project-local identities when no image exists. */
export function namedDialogueSpeakers(prompt: string) {
  const names = new Map<string, string>();
  for (const match of prompt.matchAll(/(?:^|[.!?\n]\s*)(@?[\p{Lu}][\p{L}\p{N}_-]*(?: [\p{Lu}][\p{L}\p{N}_-]*){0,2})\s+(?:says|asks|replies|answers|whispers)\s*:\s*<d>/gu)) {
    const name = match[1].replace(/^@/, "");
    names.set(name.normalize("NFKC").toLowerCase(), name);
  }
  return names;
}
