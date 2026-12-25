export type NamedReference = { id: string; name: string; slug?: string; description?: string; category?: string };
const quotedText = () => /“[^”]*”|"[^"\n]*"|‘[^’]*’|(?<![\p{L}\p{N}_])'[^'\n]*'/gu;

export function referenceHandle(reference: { name: string; slug?: string }) {
  return (reference.slug || reference.name).replace(/^@+/, "");
}

function aliases(reference: { name: string; slug?: string }) {
  const handle = referenceHandle(reference);
  // DB slugs may use underscores or hyphens interchangeably; normalize both directions.
  const hyphenated = handle.replace(/_/g, "-");
  const underscored = handle.replace(/-/g, "_");
  // Image names with spaces also match @snake_case and @kebab-case mentions.
  const name = reference.name.replace(/^@+/, "");
  const snaked = name.replace(/[\s-]+/g, "_");
  const kebab = name.replace(/[\s_]+/g, "-");
  return [...new Set([handle, hyphenated, underscored, name, snaked, kebab, handle.replace(/[_-]+/g, " ")])];
}

/** Match only unambiguous names of attached references, longest names first. */
export function matchProjectReferences(text: string, references: NamedReference[], allowed: string[]) {
  const names = new Map<string, NamedReference[]>();
  for (const ref of references.filter(ref => allowed.includes(ref.id))) {
    for (const alias of new Set(aliases(ref).map(name => name.toLocaleLowerCase()))) {
      const key = alias.toLocaleLowerCase();
      names.set(key, [...(names.get(key) ?? []), ref]);
    }
  }
  const unique = [...new Set([...names.values()].filter(refs => refs.length === 1).map(refs => refs[0]))];
  const escape = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = [...names.keys()].sort((a,b) => b.length-a.length).map(escape).join("|");
  if (!pattern) return { description: text, referenceIds: [] as string[] };
  // Quoted title lettering and speech are literal content, not image assignments.
  const quotes: string[] = [];
  const masked = text.replace(quotedText(), quote => {
    quotes.push(quote.replace(new RegExp(`@(${pattern})(?![\\p{L}\\p{N}_])`, "giu"), "$1"));
    return `\uE000${quotes.length - 1}\uE001`;
  });
  const ids: string[] = [];
  let description = masked.replace(new RegExp(`(?<![\\p{L}\\p{N}_@])@?(${pattern})(?![\\p{L}\\p{N}_])`, "giu"), (match, name: string) => {
    const matches = names.get(name.toLocaleLowerCase())!;
    const ref = (match.startsWith("@") ? matches.find(ref => ref.slug?.toLocaleLowerCase() === name.toLocaleLowerCase()) : undefined) ?? (matches.length === 1 ? matches[0] : undefined);
    if (!ref) return match;
    if (!ids.includes(ref.id)) ids.push(ref.id);
    return `@${referenceHandle(ref)}`;
  });
  // Resolve a generic room palette only when one attached image clearly matches.
  if (/\b(?:room|bedroom)[’']?s?\s+(?:approved\s+)?(?:[^.?!;“”"\n]{0,100}?\s+)?(?:palette|colou?r(?:s|ing)?|lighting|style|look)\b/i.test(description)) {
    const rooms = unique.filter(ref => /room/i.test(ref.name) &&
      (ref.category === "Location" || /\bbedroom\b/i.test(ref.description ?? "")));
    if (rooms.length === 1 && !ids.includes(rooms[0].id)) {
      ids.push(rooms[0].id);
      description = description.replace(/\b(?:room|bedroom)(?=[’']?s?\s+(?:approved\s+)?(?:[^.?!;“”"\n]{0,100}?\s+)?(?:palette|colou?r(?:s|ing)?|lighting|style|look)\b)/i, `@${referenceHandle(rooms[0])}`);
    }
  }
  description = description.replace(/\uE000(\d+)\uE001/g, (_, index) => quotes[Number(index)]);
  return { description, referenceIds: ids };
}

/** Resolve complete known names before falling back to a single unknown @tag. */
export function referenceMentionParts<T extends { name: string; slug?: string }>(text: string, references: readonly T[]) {
  const names = [...new Set(references.flatMap(aliases))].sort((a,b) => b.length-a.length);
  const escape = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const known = names.map(escape).join("|");
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}_])(@(?:${known ? `(?:${known})(?![\\p{L}\\p{N}_])|` : ""}[\\p{L}\\p{N}_]+))`, "giu");
  const resolve = (part: string) => {
    if (!part.startsWith("@")) return undefined;
    const name = part.slice(1).toLocaleLowerCase();
    const canonical = references.filter(reference => reference.slug?.toLocaleLowerCase() === name);
    if (canonical.length) return canonical.length === 1 ? canonical[0] : undefined;
    const matching = references.filter(reference => aliases(reference).some(alias => alias.toLocaleLowerCase() === name));
    return matching.length === 1 ? matching[0] : undefined;
  };
  const parts = (value: string) => value.split(pattern).filter(Boolean).map(part => ({
    text: part,
    mention: /^@[\p{L}\p{N}_]+$/u.test(part) || references.some(reference => aliases(reference).some(alias => `@${alias}`.toLocaleLowerCase() === part.toLocaleLowerCase())),
    reference: resolve(part),
  }));
  const result: ReturnType<typeof parts> = [];
  let previous = 0;
  for (const quote of text.matchAll(quotedText())) {
    result.push(...parts(text.slice(previous, quote.index)), { text: quote[0], mention: false, reference: undefined });
    previous = quote.index + quote[0].length;
  }
  return [...result, ...parts(text.slice(previous))];
}

/** Unknown, ambiguous and unattached tags must never look ready to render. */
export function referenceMentionError(text: string, references: readonly NamedReference[], allowed: readonly string[]) {
  const attached = references.filter(reference => allowed.includes(reference.id));
  const unresolved = [...new Set(referenceMentionParts(text, attached)
    .filter(part => part.mention && !part.reference).map(part => part.text))];
  if (!unresolved.length) return null;
  const actionable = unresolved;
  const reasons = actionable.map(mention => {
    const name = mention.slice(1).toLocaleLowerCase();
    const matches = references.filter(reference => aliases(reference).some(alias => alias.toLocaleLowerCase() === name));
    return matches.length > 1 ? `${mention} matches multiple images` : matches.length ? `${mention} is not added to this project` : `${mention} has no matching image`;
  });
  return `Reference needs attention: ${reasons.join("; ")}. Add or choose a project image, or edit the brief. For watermark, caption or spoken text, use quotation marks, for example "${actionable[0]}".`;
}

/** A completion replaces the whole existing mention, including its spaced suffix. */
export function referenceMentionQuery(text: string, caret: number, references: readonly { name: string; slug?: string }[]) {
  const match = /(?:^|[\s([{'”])@([^@\n]*)$/u.exec(text.slice(0,caret));
  if (!match) return null;
  const value = match[1];
  if (references.some(reference => aliases(reference).some(alias => alias.toLocaleLowerCase() === value.toLocaleLowerCase()))) return null;
  if (!references.some(reference => aliases(reference).some(alias => alias.toLocaleLowerCase().startsWith(value.toLocaleLowerCase())))) return null;
  const start = caret-value.length-1;
  const existing = references.flatMap(aliases).sort((a,b) => b.length-a.length).find(alias =>
    text.slice(start+1,start+1+alias.length).toLocaleLowerCase() === alias.toLocaleLowerCase() &&
    !/[\p{L}\p{N}_]/u.test(text[start+1+alias.length] ?? ""));
  return { start, end: existing ? start+1+existing.length : caret, value };
}
