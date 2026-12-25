import { maxStorySyllables, splitStorySpeech, storyDialogueSyllables } from "./director-contract.ts";

/** Budget source passages without deciding whether prose is dialogue or narration. */
export function directorSpeechPreflight(story: string) {
  let section = "";
  const passages = story.split(/\n\s*\n/).flatMap(block => {
    const lines = block.trim().split("\n");
    if (/^(?:scene|chapter|act)\s+\d+\b/i.test(lines[0])) {
      section = lines.shift()!;
    }
    const text = lines.join("\n").trim();
    if (!text) return [];
    const explicitSpeech = /<(?:d|n)(?:\s[^>]*)?>/i.test(text);
    const parts = splitStorySpeech(explicitSpeech ? text : `<d>${text}</d>`);
    return parts.map(lines => ({
      section,
      // Untagged passages can contain visual directions. They are advisory.
      source: lines.map(line => line.text).join(" "),
      syllables: storyDialogueSyllables(lines.map(line => `${line.openTag}${line.tagPrefix}${line.text}${line.closeTag}`).join(" ")),
      assignment: explicitSpeech ? "explicit-speech" : "unclassified-source",
    }));
  });
  return { maxSyllables: maxStorySyllables, passages };
}
