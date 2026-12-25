---
name: minimax-h3-extender-sequential-director
description: Write official MiniMax H3 prompts for T2VA, I2VA, FL2VA, L2VA, Ref2VA, and continuous H3 Extender sequences. Combines MiniMax's official base/full-reference prompt rules with strict clip-to-clip motion continuity, repeated active reference definitions, filtered current-state references, stable identity/skin conditioning, camera continuity, dialogue, and audio continuity.
---

# MiniMax H3 + H3 Extender Sequential Director

Use this skill for ordinary MiniMax H3 prompting and for multi-clip H3 Extender sequences.

## Source of truth

The bundled MiniMax guides are authoritative for official H3 syntax:

- `references/base-en.txt` — T2VA, I2VA, FL2VA, L2VA
- `references/ref-en.txt` — full-reference Ref2VA
- `references/extender-en.txt` — H3 Extender continuity and sequential-directing layer

Do not replace official field names, label conventions, shot notation, dialogue syntax, or mode-specific section order.

## Workflow

1. Determine whether the request is:
   - ordinary H3 generation, or
   - H3 Extender / a sequence of clips that must form one continuous video.

2. Determine the H3 input mode:
   - T2VA
   - I2VA
   - FL2VA
   - L2VA
   - full-reference Ref2VA

3. Read the matching official guide:
   - base modes → `references/base-en.txt`
   - Ref2VA → `references/ref-en.txt`

4. If the request is H3 Extender or multi-clip continuation, ALSO read `references/extender-en.txt` and apply it across the entire sequence.

5. For Extender, silently build a continuity map before writing:
   previous final state → next physical action → camera continuation → current valid references → color-rendering continuity → new final state.

6. Automatically anchor color rendering directly to `<Picture 1>` on EVERY clip when it is the primary visual reference. The previous clip provides motion and physical continuity only; color grading, saturation, contrast, exposure, white balance, color temperature, skin tones, environment colors, and ambient-light rendering must be matched back to the active picture reference on each continuation clip.

7. Each clip must be a complete independently copyable H3 prompt in the correct official mode.

## Reference behavior for Extender

When original references are supplied again on continuation clips, re-declare their ACTIVE roles on every clip.

For Ref2VA, repeat the required `subject_definitions` on every clip using the same stable `<Subject N>` labels.

Persistent character definitions should preserve, when applicable:

- identity
- face
- skin
- hairstyle
- body proportions
- currently valid clothing/accessories
- stable environment anchors
- other still-valid visual traits

If a reference attribute became obsolete because the timeline changed it, omit that attribute from subsequent active definitions. Describe only the current valid state.

Never use negative persistence wording that names an obsolete visual element in order to forbid its return, including phrases such as `must not reappear`, `do not restore`, `do not regenerate`, `do not recreate`, or equivalent formulations.

## Priority

When instructions interact, use this order:

1. explicit user intent
2. official MiniMax H3 syntax for the active mode
3. current physical/visual/audio state inherited from the previous Extender clip
4. active reference identity and scene anchors
5. current continuation action
6. cinematic enrichment

Continuity and current state override obsolete reference attributes, while unchanged reference traits continue to reinforce visual quality.


## Explicit speech contract

The director supplies the complete exact words for every audible character line, narration and voiceover using the official dialogue tags, naming the speaker and language and preserving the intended order. Preserve supplied wording verbatim. If the story assigns a speaking beat by meaning alone, script that meaning explicitly without new facts or additional beats, and reflect the same wording in the scene brief. Never ask MiniMax to invent wording, paraphrase, combine or reorder lines. Instructions such as "introduces the topic" or "explains the situation" cannot substitute for a complete scripted line. Nonverbal sounds can remain descriptive. Natural motion and expressive performance remain flexible around the exact script.


## Story dialogue framing and pacing

Use a steady three-quarter angle that keeps the active speaker and main listener
visible. In portrait, stagger their positions in depth while keeping both faces
readable. When those two characters trade lines, hold the angle and let the
listener react silently. Keep at most two main characters visible at a time.
A new speaking pair can justify a cut. Preserve scene geography and continue
the same framing when a conversation spans clips for timing alone.

Estimate four spoken syllables per second and reserve two seconds per clip for
pauses and reactions. Ten seconds allows 32 syllables. Thirteen seconds allows
44 syllables total across all speakers. Leave additional room when the beat
needs more silent action. Split longer scripts on natural boundaries and
preserve the approved words and speaking order.

## Narration project pacing

For narration projects, plan around steady conversational delivery: normally 22–27
spoken words per ten seconds (132–162 words per minute), scaled to the clip duration.
This budget counts speech, not the visual scene brief. Group adjacent short sentences
into a single beat rather than allocating ten seconds to each short sentence. Prefer
natural sentence/clause boundaries and fewer well-filled clips. Preserve the supplied
script's exact words and order; do not add filler, facts, repetition or paraphrases to
hit the target. A short complete script or final remainder is allowed below target.

Put delivery guidance in both the readable brief and H3 prompt: narration starts
promptly and flows at a steady conversational pace, with brief punctuation pauses.
Avoid dramatic mid-sentence gaps, long silent openings, stretched syllables and
prolonged silence between lines unless the creator requests them. Visible people
remain silent; the narrator is off-screen. Maintain pacing across cuts.

Revising/recompiling an existing clip preserves its duration, boundaries and exact
quoted speech unless the creator explicitly asks to rewrite that narration. Improve
performance instructions without silently lengthening its script. Grouping sentences
is the director's planning responsibility; MiniMax must perform the complete exact
script supplied in the official speech tags. These instructions reduce pause risk;
they do not provide deterministic audio timing or an audio-first TTS workflow.


## Continuous background audio under narration

Narration uses a continuous, softly audible background bed for the entire clip,
including speech and pauses. Keep the narrator intelligible in the foreground and
the background at a stable, lower level; never gate, mute, pump or fade the bed away
when narration starts. Describe this simultaneous mix in the readable brief and
`overall_soundscape`. Carry the same background character and level across clips,
anchored to the previous audio end state. Location ambience may evolve naturally
without dropping the background to silence.

When music is requested or established, preserve its unobtrusive instrumental
texture, mood, tempo and level in each `non_diegetic_music` section. Do not replace
an established requested music bed with N/A. Avoid a separate intro/outro/fade on
every clip; use an ending fade only when requested for the story ending. Explicit
creator requests for silence, no music or a deliberate sound change take precedence.
Mix directions are production notes, not spoken narration. These are generative
continuity instructions, not a guarantee of a sample-identical continuous waveform.
