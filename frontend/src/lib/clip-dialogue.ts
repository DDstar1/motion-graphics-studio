export const SPEECH_ALIGNMENT_MESSAGE = "The clip plan couldn’t be synchronized with its spoken words. Your prompt and saved audio are safe. Please try again.";

/** The readable brief is the authority for audible words, including narration. */
function normalized(text: string): string {
  return text.normalize("NFKC").replace(/@/g, "").replace(/[‘’]/g, "'")
    .replace(/[“”"]/g, "").replace(/(?<![\p{L}\p{N}])'|'(?![\p{L}\p{N}])/gu, "")
    .replace(/[^\p{L}\p{N}'\s]/gu, " ")
    .replace(/\s+/g, " ").trim().toLowerCase();
}

// Share reporting verbs between speech assignment and exact-word validation.
// Otherwise a brief such as “Mia admits, ...” is mistaken for a silent scene.
const speechVerbPattern = String.raw`\b(?:says?|saying|asks?|asking|repl(?:y|ies|ying)|whispers?|whispering|shouts?|shouting|answers?|answering|announces?|announcing|speaks?|speaking|introduces?|introducing|explains?|explaining|narrates?|narrating|clarif(?:y|ies|ying)|admits?|admitting|confesses?|confessing|declares?|declaring|states?|stating|remarks?|responds?|responding|mutters?|murmurs?|exclaims?|boasts?|complains?|warns?|pleads?|quips?|retorts?|insists?|tells?|telling|talks?|talking|discuss(?:es|ing)?|point(?:s|ing)? out(?=\s*(?:that\b|how\b|why\b|[,:]?\s*["“])))\b`;

export function spokenLines(prompt: string): string[] {
  return Array.from(prompt.matchAll(/<d(?:\s[^>]*)?>([\s\S]*?)<\/d>|<n(?:\s[^>]*)?>([\s\S]*?)<\/n>/gi), match =>
    (match[1] ?? match[2]).replace(/^\s*\[[^\]]+\]\s*/, "").trim()).filter(Boolean);
}

/** Quoted words a brief attaches to a speaking verb, in order. */
export function quotedSpeech(brief: string): string[] {
  const lines: string[] = [];
  // Only quoted words attached to a speaking verb count, never lettering on a title card.
  // Walk the quotations in order so a speaking verb inside one quotation
  // ("Never ask about my past.") is never paired with the next one's opening mark.
  const speechLead = new RegExp(`${speechVerbPattern}[^\\n"“]{0,100}$`, "i");
  let previousEnd = 0;
  for (const match of brief.matchAll(/“([^”]+)”|"([^"]+)"/g)) {
    const lead = brief.slice(previousEnd, match.index);
    previousEnd = match.index + match[0].length;
    if (speechLead.test(lead)) lines.push(match[1] ?? match[2]);
  }
  return lines;
}

export const BRIEF_SPEECH_MESSAGE = "The scene brief's spoken words need to be synchronized with the clip plan. Your prompt and saved audio are safe. Please try again.";

export function dialogueMismatch(brief: string, prompt: string): string | null {
  const lines = spokenLines(prompt).map(normalized);
  const readable = normalized(brief);
  const consecutiveSpeech = ` ${lines.join(" ")} `;
  // A supplied quotation may be one phrase within a longer speaking beat.
  // Compare complete word sequences, independently of punctuation or tags.
  if (quotedSpeech(brief).some(line => !consecutiveSpeech.includes(` ${normalized(line)} `)))
    return BRIEF_SPEECH_MESSAGE;
  if (lines.some(line => !` ${readable} `.includes(` ${line} `)))
    return SPEECH_ALIGNMENT_MESSAGE;
  let cursor = 0;
  for (const line of lines) {
    const position = ` ${readable} `.indexOf(` ${line} `, cursor);
    if (position < 0) return SPEECH_ALIGNMENT_MESSAGE;
    cursor = position + line.length + 1;
  }
  return null;
}

export function assignsSpeech(brief: string): boolean {
  // Explicit dialogue tags are the clearest possible assignment, e.g. a
  // narration brief such as “The off-screen narrator begins promptly: <d>…</d>”.
  if (spokenLines(brief).length) return true;
  const text = normalized(brief);
  if (/\b(?:no|without) (?:speech|human voice|narration|voiceover)\b/.test(text)) return false;
  // Narration briefs can introduce exact words with timing directions rather than a reporting verb.
  if (/\b(?:off[- ]screen\s+)?narrator\b[^\n“”"]{0,160}(?:“[^”]+”|"[^"]+")/i.test(brief)) return true;
  // Silent on-screen characters can coexist with an explicitly assigned narrator.
  if (/\b(?:off[- ]screen\s+)?(?:narrator|narration|voice[- ]?over)\s*(?::|(?:says?|narrates?|reads?|speaks?)\b)/i.test(brief)) return true;
  if (/\bno (?:spoken dialogue|dialogue|speech)|\bno one speaks|\bwithout (?:speech|dialogue)|\bneither (?:character|sibling) speaks/.test(text)) return false;
  return new RegExp(speechVerbPattern, "i").test(text) || /\b(?:voiceover|dialogue|spoken)\b/.test(text);
}

/** Repair generated summaries only when their technical speech matches approved audio. */
export function alignApprovedNarrationBrief(brief: string, prompt: string, approved: string): string {
  if (!dialogueMismatch(brief, prompt)) return brief;
  if (normalized(spokenLines(prompt).join(" ")) !== normalized(approved)) return brief;
  // Keep contradictory quoted speech visible to validation; never hide a real
  // script change. Adding the authoritative line repairs omitted/fragmented prose.
  const repaired = `${brief}\n\nOff-screen narrator says: ${JSON.stringify(approved)}`;
  return dialogueMismatch(repaired, prompt) ? brief : repaired;
}

export const SILENT_SCENE_AUDIO = "No spoken words, whispers, or narration. Keep the specified nonverbal reactions, ambience, and sound effects.";

function asksForSilence(text: string) {
  return /\b(?:no|without)\s+(?:spoken\s+)?(?:dialogue|speech|spoken words|voice[- ]?over|narration)\b|\bno one speaks\b/i.test(text);
}

function suppliesDialogue(text: string) {
  if (spokenLines(text).length) return true;
  const quoted = String.raw`(?:“[^”\n]+”|"[^"\n]+")`;
  return new RegExp(`${speechVerbPattern}[^\\n"“]{0,80}${quoted}`, "i").test(text) ||
    new RegExp(String.raw`^\s*[\p{L}@][\p{L}\p{N}_@' -]{0,45}(?:\([^)\n]+\))?\s*:\s*${quoted}`, "imu").test(text) ||
    /\b(?:add|write|invent|include|create)\s+(?:(?:some|original|a short|spoken|character)\s+)*(?:dialogue|spoken lines|a voice[- ]?over)\b/i.test(text);
}

/** In a visual storyboard, speaking-like gestures alone do not supply a line. */
export function visualOnlyStory(story: string) {
  if (suppliesDialogue(story)) return false;
  return asksForSilence(story) || /^[ \t]*video prompt\s*:/im.test(story) || !assignsSpeech(story);
}

export function visualOnlyRevision(story: string, brief: string, request: string, previousPrompt: string) {
  if (asksForSilence(request) || asksForSilence(brief) && !suppliesDialogue(request)) return true;
  if (suppliesDialogue(request) || suppliesDialogue(brief)) return false;
  if (/^[ \t]*video prompt\s*:/im.test(story) && visualOnlyStory(story)) return true;
  return !spokenLines(previousPrompt).length && !assignsSpeech(brief) && !assignsSpeech(request);
}

// Sentences that say nobody talks are silence, not voice cues: "Neither Claire
// nor Devon speaks", "Claire does not speak", "through gesture rather than
// speaking". The gap stops at a conjunction that could start a speaking action.
const speakingWord = String.raw`(?:speak(?:s|ing)?|talk(?:s|ing)?|whisper(?:s|ing)?|narrat(?:e|es|ing)|murmur(?:s|ing)?|say(?:s|ing)?|call(?:s|ing)? out|mouth(?:s|ing)? words)`;
const orMoreSpeaking = String.raw`(?:\s*,?\s*\b(?:or|nor)\s+${speakingWord})*`;
const nobodySpeaks = new RegExp(String.raw`\b(?:no one|nobody|none of (?:them|the)|neither)\b(?:(?!\b(?:but|while|until|as|and|then)\b)[^.!?;,\n]){0,60}?\b${speakingWord}${orMoreSpeaking}\b`, "gi");
const doesNotSpeak = new RegExp(String.raw`\b(?:not|never|cannot|\w+n['’]t|without|rather than|instead of)\s+(?:(?:yet|ever|actually|\w+ly|anyone|either of them)\s+){0,2}${speakingWord}${orMoreSpeaking}\b`, "gi");

/** Flag cues that can make the video model improvise speech even without dialogue tags. */
export function hasUnscriptedVoiceCue(text: string) {
  if (/<\/?d>/i.test(text)) return true;
  const withoutProhibitions = text
    .replace(SILENT_SCENE_AUDIO, "")
    .replace(/\b(?:no|without|zero|avoid|never|does not|do not|don't)\s+(?:(?:any|audible|intelligible|clearly articulated|spoken|human|character|background|off-screen|off-camera)\s+)*(?:speech|dialogue|speaking|talking|whisper(?:s|ing)?|voice(?:s|[- ]?overs?)?|narration|spoken words|mouthing words)(?:\s*(?:,\s*(?:(?:or|and)\s+)?|\b(?:or|and)\s+)(?:dialogue|speech|whisper(?:s|ing)?|speaking|talking|voices?|murmur(?:s|ing)?|vocalization|crowd chatter|background voices|narration|voice[- ]?over))*/gi, "")
    .replace(/\b(?:no one|neither\s+(?:character|person))\s+speaks\b/gi, "")
    .replace(nobodySpeaks, "")
    .replace(doesNotSpeak, "");
  return /\b(?:speaks?|speaking|whispers?|whispering|talks?|talking|mouthing words|mouths words|voice[- ]?over|narrat(?:es|ing|ion)|(?:indistinct|unintelligible|familiar|off[- ](?:camera|screen))[^.!?\n]{0,18}\bvoices?|voices?\s+(?:carr(?:y|ies)|heard|from|remain|are heard)|outlin(?:es|ing) (?:the|a) plan|(?:crowd|background) chatter|call(?:s|ing)? out|murmurs?|murmuring|says?|saying)\b/i.test(withoutProhibitions);
}

/** Keep ambiguous sounds in visual-only storyboard text from becoming spoken instructions. */
export function nonverbalStoryboardText(text: string) {
  return text
    .replace(/\b(?:cold\s+)?off[- ]camera voices?\s+(?:remain(?:s)? indistinct(?: and unquoted)?|speak(?:s)? cold words to her)\b/gi,
      "a door closes off camera")
    .replace(/\b(?:indistinct|unintelligible)\s+(?:cold\s+)?voices?\s+beyond (?:the )?frame\s+remain(?:s)? audible\b/gi,
      "a door latch clicks beyond the frame")
    .replace(/\b(?:a |the )?familiar(?: but unintelligible)? voice (?:outside|carries from the corridor)\b/gi,
      "a familiar pair of taps at the door")
    .replace(/\bwhispers? silently without scripted words\b/gi, "signals silently with a small gesture")
    .replace(/\b(?:quietly outlining|whispering) a plan(?: without scripted words)?\b/gi, "signalling the plan with quiet gestures")
    .replace(/\basking questions frantically\b/gi, "appealing with a frantic look and an open hand")
    .replace(/\bclap, cheer, and call out indistinctly\b/gi, "clap and cheer wordlessly");
}

/** Last resort for a visual-only clip: turn leftover voice cues into gestures and
 * drop invented lines, so one stray word cannot fail the whole prompt update. */
export function withoutVoiceCues(text: string) {
  if (!hasUnscriptedVoiceCue(text)) return text;
  return text.split(SILENT_SCENE_AUDIO).map(part => part
    .replace(/\s*[:,]?\s*["“]?<d>[\s\S]*?<\/d>["”]?(?:\s*[.!?])?/gi, ".")
    .replace(/<\/?d>/gi, "")
    // Sentences without a cue, including "no speech" instructions, stay as written.
    .split(/(?<=[.!?;\n])/)
    .map(sentence => hasUnscriptedVoiceCue(sentence) ? silentSentence(sentence) : sentence).join("")
  ).join(SILENT_SCENE_AUDIO);
}

function silentSentence(sentence: string) {
  return sentence
    .replace(/\b(?:crowd|background) chatter\b/gi, "quiet room tone")
    .replace(/\boutlin(?:es|ing) (?:the|a) plan\b/gi, "gesturing over the plan")
    .replace(/\b(?:speaks|talks|whispers|murmurs|says|narrates|calls out|mouths words)\b/gi, "gestures")
    .replace(/\b(?:speak|talk|whisper|murmur|say|call out)\b/gi, "gesture")
    .replace(/\b(?:speaking|talking|whispering|murmuring|saying|narrating|calling out|mouthing words)\b/gi, "gesturing")
    .replace(/\b(?:voice[- ]?overs?|narration|voices?)\b/gi, "quiet ambience")
    .replace(/[^\S\n]*[:,]?[^\S\n]+(?=[.!?;]|$)/gm, "");
}
