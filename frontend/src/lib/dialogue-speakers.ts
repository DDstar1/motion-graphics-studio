import { matchProjectReferences, referenceHandle, type NamedReference } from "./reference-mentions.ts";

/**
 * Project references named as the speaker of each dialogue line, in speaking
 * order. The Director names the speaker immediately before every <d> tag, so
 * the last reference named in the clause that introduces a line is its
 * speaker, whether it is written as @handle, a plain name or <Picture N>.
 */
export function dialogueSpeakerIds(prompt: string, references: NamedReference[], allowed: string[], clipReferenceIds: string[] = []) {
  const handles = new Map<string, string>();
  for (const reference of references.filter(reference => allowed.includes(reference.id)))
    handles.set(referenceHandle(reference).replace(/^@+/, "").toLocaleLowerCase(), reference.id);
  const speakers: string[] = [];
  let previousEnd = 0;
  for (const line of prompt.matchAll(/<d>[\s\S]*?<\/d>/gi)) {
    const lead = prompt.slice(previousEnd, line.index);
    previousEnd = line.index + line[0].length;
    // Only the clause right before the tag introduces this line.
    const clause = (lead.split(/[.!?;\n]\s/).pop() ?? "").replace(/<Picture (\d+)>/gi, (label, number) => {
      const reference = references.find(item => item.id === clipReferenceIds[Number(number) - 1]);
      return reference ? `@${referenceHandle(reference)}` : label;
    });
    const named = matchProjectReferences(clause, references, allowed).description;
    const mentions = [...named.matchAll(/@+([\p{L}\p{N}_-]+)/gu)]
      .map(mention => handles.get(mention[1].toLocaleLowerCase())).filter((id): id is string => Boolean(id));
    const speaker = mentions.at(-1);
    if (speaker && !speakers.includes(speaker)) speakers.push(speaker);
  }
  return speakers;
}

/**
 * A clip's references with every speaker attached. Missing speakers are
 * appended, so existing <Picture N> labels keep pointing at the same images.
 */
export function withDialogueSpeakers(clipReferenceIds: string[], speakers: string[], limit = 9) {
  const ids = [...clipReferenceIds];
  for (const speaker of speakers) if (!ids.includes(speaker) && ids.length < limit) ids.push(speaker);
  return ids;
}
