export type DeliveryCue = { beforeWord: number; tag: string };
/** Insert performance cues only. The original words, order and punctuation are never rewritten. */
export function insertDeliveryCues(text: string, cues: DeliveryCue[]) {
  if (/<[^>]+>/.test(text)) throw new Error("Eleven v4 does not support SSML. Use bracketed delivery cues instead.");
  const words = [...text.matchAll(/\S+/g)];
  if (cues.length > 12) throw new Error("Use no more than 12 delivery cues per track.");
  const positions = new Set<number>();
  const edits = cues.map(cue => {
    if (!Number.isInteger(cue.beforeWord) || cue.beforeWord < 0 || cue.beforeWord >= words.length || positions.has(cue.beforeWord)
      || !/^[a-zA-Z][a-zA-Z ,'-]{0,79}$/.test(cue.tag)) throw new Error("The delivery cues were invalid. Your spoken words were kept unchanged.");
    positions.add(cue.beforeWord);
    return { offset: words[cue.beforeWord].index!, tag: cue.tag };
  }).sort((a, b) => b.offset - a.offset);
  let result = text;
  for (const edit of edits) result = `${result.slice(0, edit.offset)}[${edit.tag}] ${result.slice(edit.offset)}`;
  if (result.length > 5000) throw new Error("Leave room within the 5,000-character limit for delivery cues.");
  return result;
}
