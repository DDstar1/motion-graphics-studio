"use client";

import { useState } from "react";
import { Copy, Check } from "lucide-react";
import styles from "./guide.module.css";

const GUIDE_TEXT = `ClipWeave Prompt Guide — Quick Reference for AI Assistants

HOW TO RETURN THE FINISHED PROMPT
Honor the user's chosen project type. If they haven't chosen one, use the intended result to select one of these destinations:
- Original idea for a new story acted out on screen. Paste into “What do you want to create?”
- Book scene for a dramatized adaptation of an existing passage or screenplay. Paste into “Your scene”.
- Narration for a story or essay told in voice-over, including a passage the user wants read aloud. Paste into “Narration prompt”.

Start your reply with one sentence naming the chosen project type and its exact field. For example, “Create a Book scene project and paste the block below into ‘Your scene’.”
Then put the complete, ready-to-paste prompt in one fenced plain-text code block so the user can copy it in one action. Keep the project recommendation, paste instructions and any comments outside the block. Fill in the prompt with the user's material and follow the structure for the chosen type below.

GENERAL LIMITS:
- Story: max 50,000 characters
- Title: max 160 characters
- Style: max 200 characters
- Clips per project: max 60
- Reference images per project: max 9
- Aspect ratios: 16:9, 9:16, 1:1

GENERATION FUNDING:
- New users start with a ₦3,000 balance for standard generation.
- The platform chooses and provisions the GPU automatically; do not instruct the user to rent a GPU for the normal flow.
- Tell the user that the estimated GPU cost is shown before generation begins.
- For a full story, generation continues clip by clip until the balance cannot cover the next clip; then it pauses and explains the amount needed to continue.

STORY CLIP DIALOGUE (ORIGINAL IDEA AND BOOK SCENE):
- Plan each story clip for 11 seconds with a hard cap of 44 spoken syllables total across all speakers.
- Count only the words spoken in the clip, including numbers as read aloud. Put speaker names, emotions and camera directions outside the quotes.
- Use fewer syllables when a clip needs pauses, reactions or physical action.
- If dialogue exceeds 44 syllables, split it into consecutive clips at a sentence break or speaker change. Preserve the original words and their order. Check the syllable total for every resulting clip.

PROJECT TYPE 1: ORIGINAL IDEA (MiniMax H3 lip-sync)
Characters speak on-screen with generated voices. No separate narration.
Structure: numbered parts → SETTING, AMBIENCE AND MUSIC, SCENE with visual directions, DIALOGUE with speaker + (emotion).
Required blocks: VISUAL STYLE, FILM, CHARACTERS (once, identical across all parts), VOICE AND SOUND.
Rules: "No narrator, no voice-over". Put the exact dialogue in quotes. Default to a steady angle that keeps the speaker and listener visible, with at most two main characters in frame.

PROJECT TYPE 2: NARRATION (ElevenLabs voiceover)
A narrator tells the story; video renders to match spoken audio.
Structure: prose paragraphs (Director splits into narration beats automatically).
Required blocks: VISUAL STYLE, NARRATOR VOICE.
Rules: write naturally, vivid visual descriptions, quoted dialogue becomes overlaid speech, @ReferenceName for references.

PROJECT TYPE 3: BOOK SCENE (paste existing text)
Adapt a novel, screenplay or short-story excerpt into visual clips.
Structure: paste source text as-is with VISUAL STYLE at top.
Optional: CHARACTERS block if source lacks visual detail.
Rules: no reformatting needed, reference images anchor the adaptation.

REFERENCE IMAGES:
- Use the exact @Name of each attached image in the scene visuals. Include the visible speaker, listener and setting when they have references.
- Keep @handles outside quoted dialogue.
- Categories: Character (person), Location (place), Object (prop/vehicle).`;

export default function CopyGuideButton() {
  const [copied, setCopied] = useState(false);

  function copy() {
    navigator.clipboard.writeText(GUIDE_TEXT).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    });
  }

  return (
    <button type="button" className={styles.copyGuideBtn} onClick={copy}>
      {copied ? (
        <>
          <Check size={16} /> Copied for AI
        </>
      ) : (
        <>
          <Copy size={16} /> Copy guide for AI
        </>
      )}
    </button>
  );
}
