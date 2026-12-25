# Unified Story projects: narration and dialogue in one project

Last updated: 2026-12-18

**Status:** plan only. Nothing here is built yet.

**Update 2026-12-18:** clip voice modes and Story narration settings are built. The narration engine is the creator's choice (Standard or ElevenLabs), replacing "ElevenLabs only" below. ElevenLabs narration now reaches Story narration clips after render; mixed clips are not yet handled. See `src/lib/server/README.md`.

**Owner decisions (2026-12-14):**
- One **Story** project replaces the book scene, idea and narration project types.
- The AI agent (Director) decides, clip by clip and line by line, what is on-screen dialogue and what is narrator voiceover.
- The agent also decides how faithfully to keep the user's text. There is no user toggle.
- MiniMax must never lip-sync a character to narration.
- **There is no voice mode switch for users.** A clip's type (dialogue, narration or mixed) is worked out from its lines. To change it, the user describes the change ("make this just the narrator over the empty shop") through the normal Update prompt flow.
- **Narration is ElevenLabs only.** MiniMax never speaks narration and is never given a narrator voice sample, in any clip of a Story project.

---

## 1. Goal

A single story can move freely between:

- **Narrator voiceover:** a voice that belongs to no on-screen character ("Three weeks later, the shop was empty.").
- **On-screen dialogue:** characters speaking, lip-synced by MiniMax, then converted to their ElevenLabs voices.
- **Book-style scenes:** mostly narrated prose, with characters speaking their quoted lines.
- **Original ideas:** the agent writes the story and chooses where narration helps.

Merging then produces one video containing all of it, the same as today.

## 2. How it works today

The project type (`comfyTR_projects.project_kind`: `scene`, `idea` or `narration`) decides the whole pipeline. About 30 files branch on `project_kind === "narration"`.

| Stage | Narration project | Scene / idea project |
|---|---|---|
| Planning | `narration-plan.ts` extracts the spoken text (`extractNarrationPrompt`), buys the whole narration from ElevenLabs once, and splits it into beats of 10 s or less (`narrationBeats`). Each clip is one beat, and its words are kept exactly. | The Director writes clips. Spoken lines are `<d>…</d>` tags in `technical_prompt` (`spokenLines` in `clip-dialogue.ts`). |
| Clip length | The length of the narration beat (`render-workflow.ts:27`). | Always 11 s. |
| Voice samples sent to MiniMax | Two narrator engines exist (`NarratorVoice.engine`). **Native:** the narrator's sample goes to MiniMax and MiniMax speaks the narration (`narratorPath`, `render-workflow.ts` `isNarration` branch). **ElevenLabs:** the voice is `source: "generated"`, so no sample is sent. The narration words still appear to reach the MiniMax prompt as `<d>` lines; its speech is muted and replaced afterwards. | Up to 3 character samples, only when the prompt has spoken dialogue. |
| Before render | `renders/route.ts:320` checks the clip's ElevenLabs narration audio still matches its text. | — |
| Worker subtitle timing | `subtitle_engine: "elevenlabs"` (`vast-dispatch.ts:81`). | `whisperx`. |
| After render | `applyClipNarration` (`apply-narration.ts`) mutes the original audio, lays the ElevenLabs narration at 0 s, and trims the clip to the narration's length. | The dialogue job (`dialogue-jobs.ts`) transcribes, maps speakers to characters, buys ElevenLabs lines, and places them with `applyClipDialogue`. |
| Mutual exclusion | `dialogue-jobs.ts:154` skips dialogue for narration projects. | `apply-dialogue.ts:26` returns `unchanged` if any narration sound is already on the clip. |
| Playback | Soundtrack is fixed to ElevenLabs, and the selector is hidden (`clip-editor.tsx:531,538`). | MiniMax / ElevenLabs selector. |
| Subtitles | Built from ElevenLabs word timings (`server/subtitles.ts:57`). | Built from the transcript or the scripted dialogue timing. |
| Merge | Blocked while narration is still being applied (`merge/route.ts:29`). | — |

Narrator engines on production narration projects (2026-12-14): 45 ElevenLabs, 12 platform voice samples (native MiniMax speech), 1 native generated, 1 with no narrator.

The two pipelines are deliberately exclusive today. That is the main thing the plan has to undo, safely.

## 3. Design principles

1. **Narration is ElevenLabs only, and MiniMax never speaks it** (owner decision).
   - Every narration line, in narration clips and mixed clips alike, is ElevenLabs audio laid over the finished render.
   - No narrator voice sample and no narration words are sent to MiniMax. The words are removed from the MiniMax prompt and replaced with a "no one speaks" instruction for that time.
   - Native (MiniMax-spoken) narration stays only for old narration projects that already use it. Story projects cannot choose it.
   - During the narration window, the prompt asks for shots that cannot lip-sync: wide shots, characters with their backs to the camera, listening or walking, hands, objects, the room, establishing shots.
2. **Reuse the two existing pipelines** instead of writing a third. A clip is narration, dialogue, or mixed, and each part goes through the code that already works.
3. **Existing projects keep working unchanged:**
   - Every current clip gets a mode backfilled from its project's type.
   - No re-render, no re-purchase, no change in playback or merges.
4. **Never buy the same speech twice.**
   - Keep the ElevenLabs credit guard (`budgetedElevenRequest`) and the "paid conversion is never retried automatically" rule in `recoverDialogueJobs`.
   - Narration and dialogue sounds keep deterministic ids (`elevenAssetId`).
5. **Ship in phases.** Each phase is deployable alone, with tests, and leaves production consistent.

## 4. Data model

### 4.1 Clip type, derived from the clip's lines

A clip's type is **never chosen by the user** (owner decision, 2026-12-14). It follows from the compiled `technical_prompt`:

| Lines in the prompt | Type |
|---|---|
| Only `<n>` narrator lines (or no speech at all in a narration-only cutaway) | `narration` |
| Only `<d>` character lines | `dialogue` |
| Both | `mixed` |

- **Stored, but always computed.** The type is stored in a column so rendering, audio and playback don't have to re-parse prompts. It is recomputed on the server whenever `technical_prompt` is saved, and is never accepted from the page or the Director.
- **Legacy projects:** in old narration projects, the narration is written as `<d>` lines, so their clips are typed from the project instead. Narration projects give `narration`; scene and idea projects use the table above.

```sql
alter table public."comfyTR_clips"
  add column if not exists voice_mode text
  check (voice_mode in ('dialogue', 'narration', 'mixed'));
-- Backfill: narration projects -> 'narration', everything else -> 'dialogue'.
update public."comfyTR_clips" c set voice_mode =
  case when p.project_kind = 'narration' then 'narration' else 'dialogue' end
from public."comfyTR_projects" p where p.id = c.project_id and c.voice_mode is null;
```

- **Null means fall back to the project type.** This way a page or worker running older code never breaks.
- **Kept in step by the database:** a trigger recomputes `voice_mode` from `technical_prompt` on insert and update, so no writer, including an old open tab, can leave it wrong. The parsing rule is mirrored in `src/lib/voice-mode.ts` and both are tested against the same cases.
- Later, the column can be made `not null`.

### 4.2 Narrator voice on every project

`comfyTR_projects.default_narrator_voice` already exists. It becomes available to all story projects, not just narration ones.

- **UI:** the narrator voice picker moves into the Story tab beside the other settings. In Story projects it lists ElevenLabs voices only.
- **No narrator chosen:** the agent may still plan narration. Rendering narration then asks for an ElevenLabs narrator voice first, the same error style as `narrationAudioError`.
- **ElevenLabs unavailable** (credit guard closed): narration clips can't render. Dialogue clips can still render.

### 4.3 Narration lines inside a mixed clip

- **New tag in `technical_prompt`:**
  ```
  <n start="0" end="3.2">Three weeks later, the shop was empty.</n>
  ```
- **Spoken-line helpers:**
  - `spokenLines` keeps returning only `<d>` lines (character speech).
  - A new `narratorLines(prompt)` returns `<n>` lines with their planned windows.
- **What MiniMax receives:**
  - The `<n>` element is removed before the prompt goes to MiniMax (in `render-workflow.ts`).
  - In its place goes a visual instruction for that window: "no one speaks; mouths closed; wide shot of …".
- **Clip-level fields:**
  - `narration_text`, already a clip column, holds the joined narrator text.
  - The audio itself comes from a narration passage (section 4.5). A clip's `<n>` tag points to its slice: `<n passage="…" slice="0" start="8.4" end="11">…</n>`.

### 4.4 One helper replaces the project-type checks

```ts
// src/lib/voice-mode.ts
export type VoiceMode = "dialogue" | "narration" | "mixed";
/** Derives the type from the clip's lines, with the legacy narration-project rule. */
export function voiceModeFromPrompt(projectKind: string | undefined, technicalPrompt: string): VoiceMode
/** Reads the stored type, falling back to voiceModeFromPrompt when it is null. */
export function clipVoiceMode(project: { kind?: string; project_kind?: string },
                              clip: { voiceMode?: VoiceMode | null; voice_mode?: string | null; technicalPrompt?: string; technical_prompt?: string | null }): VoiceMode
```

Every `project_kind === "narration"` branch listed in section 2 asks `clipVoiceMode(project, clip)` instead. Project-wide checks, such as the merge "narration pending" guard, ask "does any clip need narration?".

### 4.5 Narration passages (narration that runs across clips)

Narration can be continuous while the video cuts. One passage may start at the end of a dialogue clip, run through one or more cutaway clips, and finish at the start of the next dialogue clip. It is heard as one unbroken take.

**This extends what narration projects already do.** Today `prepareNarrationPlan` buys the whole script as one ElevenLabs recording. `narrationBeats` then cuts it into beats of 10 s or less, each with a `sourceOffset` and `duration`, and each clip plays its own slice (`applyClipNarration` places it with `sourceOffset`). Merged back to back, the slices form one continuous take.

**New table:**

```sql
create table public."comfyTR_narration_passages" (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  project_id uuid not null references public."comfyTR_projects"(id) on delete cascade,
  position int not null,              -- order within the story
  text text not null,                 -- exact narrator words
  voice jsonb not null,               -- ElevenLabs narrator voice used for the recording
  sound_id uuid,                      -- the one ElevenLabs recording (comfyTR_background_sounds), null until bought
  words jsonb,                        -- ElevenLabs word timings for the recording
  slices jsonb not null default '[]', -- [{ clipId, sourceOffset, duration, clipStart }]
  updated_at timestamptz not null default now()
);
-- RLS: owner-only, like the other project tables.
```

- **Slices:** each slice says which clip plays it, where in the recording it starts (`sourceOffset`), how long it is (`duration`), and where in the clip it begins (`clipStart`).

**Worked example** (one passage across a cut and a cutaway):

| Clip | Clip time | Narration slice | Picture |
|---|---|---|---|
| 4 (dialogue) | 0–8.4 s | — | Chris and Grace talk (MiniMax lip-syncs them). |
| 4 | 8.4–11 s | 0–2.6 s: "Three weeks later, the shop was empty." | Grace alone, looking at the door. No one speaks. |
| 5 (cutaway, narration only) | 0–4.0 s | 2.6–6.6 s: "Nobody came back for the chair. Not that week, not that month." | The empty showroom; the chair by the window. |
| 6 (dialogue) | 0–2.5 s | 6.6–9.1 s: "Then, one Monday, the door opened." | The door opens; Chris walks in, mouth closed. |
| 6 | 2.5–11 s | — | Chris and Grace speak. |

**How a passage is built:**
1. **Agent:** writes the passage and marks which clips it spans and roughly how much belongs in each. Each slice of a dialogue clip is at most about 3.5 s. Cutaway clips can be all narration, up to their full length.
2. **Buy once:** ElevenLabs makes the whole passage as one recording, through the credit guard with a deterministic id (`elevenAssetId(owner, [passageId, text, voiceId])`). One recording keeps the voice, pace and breathing continuous.
3. **Split by word timings:** the split falls between words, preferring the longest pause nearest the planned split point, and never inside a word. The real slice lengths then fix each clip's silent window and each cutaway clip's length.
4. **Render:** each clip's MiniMax prompt gets "no one speaks" for its window, never the words. Windows come from the recording, so regenerating a clip keeps them identical.
5. **After render:** each clip places its slice (`start = clipStart`, `sourceOffset`, `duration`) and mutes the original audio for that window. A clip with dialogue merges this with its dialogue placements, as in section 4.3.
6. **Joins:** slices meet back to back in the merge. To avoid clicks, split at pauses and add a 10–20 ms fade at each inner edge. Check this on the first test merge, including copy-mode merges, where AAC priming can shift audio slightly.
7. **Subtitles:** each clip's narrator cues come from the recording's word timings that fall within its slice, offset to `clipStart`.

**Editing:**
- **Changing a passage's text or voice** reuses a saved take if one matches (section 4.6); otherwise it buys one new recording. It then re-slices the recording. If the length changed, it is fitted by speeding up or slowing down within limits (section 4.7). Only beyond those limits does the editor list the affected clips for re-render, and it asks before anything is bought or re-rendered.
- **Deleting or reordering a clip inside a passage** makes the agent re-plan that passage's slices. Clips outside it are untouched.
- **Playing one clip alone** gives only its fragment of the sentence. The whole passage is heard in merged playback. No extra indicator is added for this.

**Existing narration projects:** each existing beat becomes a passage with one slice pointing at the same recording and offset, so nothing is rebought or re-rendered. Alternatively, keep them on today's path and use passages only for Story projects.

### 4.6 Voice per narration section, with saved takes reused

**Owner decision (2026-12-14):** the voice can be changed for every narration section. Speech is only generated again when the words or the voice don't match a take already saved.

**Choosing a voice:**
- Each passage has its own voice (`comfyTR_narration_passages.voice`), defaulting to the project's narrator.
- The picker lists the project narrator, other ElevenLabs narrator voices, and the characters' ElevenLabs voices. That last group covers a character's inner voice ("She remembered…" spoken in Grace's own voice while her lips stay still). Every option is ElevenLabs. MiniMax never receives any of these lines.
- Before confirming, the picker shows either **"Saved — free"** or **"New take — about N credits"**.

**Saved takes (reuse instead of re-buying):**
- **This already exists.** `narration-audio.ts` builds the narration sound id from the exact words (canonical form), the ElevenLabs voice, the model (`eleven_v4`) and its settings (`elevenAssetId(owner, ["timed-narration-v1", project, canonical, voiceId, "eleven_v4", .5, .75])`). Before buying, it checks for a ready row with that id and reuses it (`reused: true`). Passages keep exactly this rule.
- **Changing voice A → B** buys B once. **Changing back to A** reuses the saved take for free. Running the same words and voice again never buys twice.
- **A new take is bought only when** the words, the voice, the model or the voice settings differ from every saved take.
- **Old takes are kept** (the `comfyTR_background_sounds` row, the audio file and the word-timing manifest), so switching back stays free. They are removed only by the existing project-deletion cleanup.
- **Scope: per project** (the project id is part of the sound id), as today. The same sentence in another project is bought again. Reusing takes across an account is possible later, at the cost of takes outliving projects.
- **One recording per passage.** Changing one sentence of a passage buys that whole passage again. This keeps the voice natural across sentences. Recording sentence by sentence would make edits cheaper but can sound stitched together at the joins.

**When the new take's length differs:** see section 4.7.

### 4.7 Fitting narration to its space by speeding up or slowing down

A different voice, or edited words, rarely gives the same length as the gaps the videos were rendered with. Instead of always re-rendering, the take is sped up or slowed down to fit.

**How:**
- ffmpeg's `atempo` filter changes speed **without changing pitch**. The processor already runs ffmpeg, so this is free: the saved take is reused and only adjusted while it is mixed in.
- **The saved original take is never changed.** The speed factor is stored on the placement, so a later re-render can go back to natural speed.

**Rules for a new take against the gaps it must fill:**

| New take compared with its space | What happens |
|---|---|
| Same length or shorter | Used at natural speed; the rest of the gap stays silent. No re-render. |
| Up to about **15% too long** (or noticeably too short, if the user prefers it to fill the space) | Sped up (or slowed down) to fit exactly. No re-render. |
| More than about 15% off | The user chooses: **"Squeeze anyway (will sound N% faster)"**, or **"Re-render these clips to make room"**, with the clips listed. Nothing happens without that choice. |

- **Audible limits** (typical, not yet measured on our voices): up to about 10% is hard to notice, 10–20% is noticeable but fine for narration, and beyond about 20% sounds rushed or dragged. The 15% limit is a setting, to be tuned after a listening test.
- **Passages across several clips:** the whole passage is sped up **evenly** by one factor, never just the slice that is too long, so the narrator never changes pace at a cut. Slices are then re-cut from the adjusted timeline at the same word boundaries.
- **Subtitles:** the word timings are scaled by the same factor, so captions stay in sync.
- **Alternative:** ElevenLabs' own speed setting re-reads the line at a different pace, which may sound more natural. It counts as a new paid take, though, and whether it works with `eleven_v4` is unverified. ffmpeg speed-up comes first because it is free.

**Data changes:**
- **Processor:** `Sound` placements (`fastapi_video_procrossing_backend/app/models.py`) gain `tempo: float = 1.0`, limited to 0.8–1.25. The mixer applies `atempo` before placing the sound, and the placed duration is the source duration divided by `tempo`. A request without `tempo` behaves exactly as today.
- **Website:** `SoundPlacement` gains the same optional `tempo`. A passage stores its chosen factor so every slice uses the same one.
- **In-process fallback editor** (`edit-video.ts`): supports `tempo` the same way, or refuses tempo placements and waits for the processor.

## 5. Phases

### Phase 0: groundwork (no visible change)

**Goal:** route every decision through `clipVoiceMode` with behaviour identical to today.

1. Add the migration from section 4.1: the column, the backfill and the recompute trigger.
2. Add `src/lib/voice-mode.ts` and its tests, using the same cases as the trigger tests.
3. **Read only** `voice_mode` in `project-store.ts`, mapped to `Clip.voiceMode` in `studio-model.ts`. The page never writes it.
4. Replace the project-type checks in these files with `clipVoiceMode`:
   - `render-workflow.ts`
   - `narration-workflow.ts`
   - `renders/route.ts`
   - `vast-dispatch.ts`
   - `apply-narration.ts`
   - `dialogue-jobs.ts`
   - `apply-dialogue.ts`
   - `clip-playback.ts`
   - `server/subtitles.ts`
   - `merge/route.ts`
   - `clip-editor.tsx`
   - `planning-jobs.ts`
   - `director.ts`
   - `director-contract.ts`
5. **Tests:** for every touched decision, a table test showing:
   - A narration project gives the same result as before.
   - A scene or idea project gives the same result as before.
6. **Ship:** migration first, then the website. Nothing changes for users.

**Risk:** low. It is mechanical, and the fallback keeps unchanged behaviour when `voice_mode` is null.

### Phase 1: each clip is narration or dialogue

**Goal:** one project can hold narration clips and dialogue clips side by side.

**Director (`director-contract.ts`, `director.ts`, `planning-jobs.ts`):**
- The Director only writes lines: `<d>` for characters and `<n>` for the narrator. The clip's type follows from them (section 4.1). The Director never sets the type directly.
- New planning rules in the Director's instructions:
  - **When to use the narrator:** time jumps, summaries, inner reflection, book prose, and openings or closings. Use character lines when characters talk to each other on screen.
  - **Faithfulness (the agent decides; owner decision):**
    - If the user's text reads as a narration script or quoted speech, keep those words exactly.
    - If it reads as book prose, keep the source's events and quoted lines, and turn the narration passages into narrator lines.
    - If it is a short idea, write freely.
  - **Narration clips:** follow today's narration rules. No on-screen character speaks, and the length fits the narration.
  - **Dialogue clips:** follow today's dialogue rules.
- **Narration clips in a mixed project:** narration is bought per clip, not as one script for the whole project.
  - The text comes from the Director's narration clips.
  - The cost is estimated and approved the same way as today's narration consent flow (`prepareNarrationPlan`'s estimate and approval).
  - Beats over 10 s are split, reusing `narrationBeats`.
- Old narration projects keep using `prepareNarrationPlan` unchanged.

**Rendering:**
- A narration clip uses today's ElevenLabs narration path, tightened:
  - no narrator sample to MiniMax
  - narration words removed from the MiniMax prompt and replaced with "no one speaks"
  - ElevenLabs timing
  - `applyClipNarration` after render
- A dialogue clip uses today's dialogue path.
- In both cases the decision comes from the clip, not the project.

**After render:**
- `applyClipNarration` runs for narration clips.
- The dialogue job runs for dialogue clips.
- `dialogue-jobs.ts:154` checks the clip's mode, not the project's.

**Playback and subtitles:**
- Narration clips keep the fixed ElevenLabs soundtrack.
- Dialogue clips keep the selector.
- The project's "Story default" soundtrack still applies to dialogue clips.

**UI:**
- **Clip cards stay as they are today** (owner decision, 2026-12-14). There are no type badges, passage markers or extra narration text on the cards. The clip's prompt already shows who speaks.
- **Clip editor:** no type control. To change who speaks, the user asks in plain words through Update prompt ("make this clip just the narrator over the empty shop", "let Grace say this line instead of the narrator"). The agent rewrites the lines and the type follows. If the rewrite drops narration or dialogue that was already bought, the review screen says so before the user accepts.
- **Story tab:** gets the narrator voice picker.

**Tests:**
- Type derivation: narrator-only, character-only, both, neither, and legacy narration projects. The same cases run against the database trigger.
- The page and the Director cannot set the type directly.
- Planning: mixed output keeps narration words exactly when the input is a narration script.
- Render workflow: chooses the right voice samples per clip.
- Playback: options per clip mode.
- `apply-*`: still exclusive per clip in this phase.

**Verification:**
- One mixed test project: 2 narration clips and 2 dialogue clips, rendered on the normal queue.
- **Cost:** ordinary renders plus ElevenLabs credits for a few lines. Ask the owner first.

### Phase 2: narration inside dialogue clips and across cuts (`mixed` + passages)

**Goal:**
- A short narrator line and character dialogue in the same 11-second clip, with no lip-sync risk.
- Narration that continues unbroken across cuts and cutaway clips while the video changes (section 4.5).
- A voice choice for each narration section, reusing saved takes (section 4.6), and fitting new takes by speeding up or slowing down instead of re-rendering where possible (section 4.7).

**Director:**
- May mark a clip `mixed` and write `<n start end>` lines alongside `<d>` lines.
- May write a narration passage spanning several clips, including cutaway clips that are narration only, and say roughly how much of it each clip carries.
- **Limits:**
  - Narration inside a mixed clip is at most one sentence and about 3.5 s, roughly 9 words.
  - Narrator and character speech never overlap.
  - Longer narration must be a narration clip of its own, or a passage continuing into a cutaway clip.
- For each `<n>` window, it writes the visual instruction for a shot that cannot lip-sync (wide, from behind, listening, objects).

**Render (`render-workflow.ts`):**
- Removes `<n>` elements from the MiniMax prompt and inserts "no one speaks; mouths closed" for the window.
- **Never attaches the narrator voice sample.**
- Character samples are attached as for dialogue.

**Narration audio:**
- Every narrator line belongs to a passage (a line inside one clip is simply a one-slice passage). Each passage is bought from ElevenLabs as one recording before rendering, so its real length and split points are known (section 4.5).
- If the real length doesn't fit the window, the window is extended within the clip, or the plan is sent back to the Director.
- It uses the same credit guard and deterministic id (`elevenAssetId(owner, [passageId, text, voiceId])`, one recording per passage).

**After render: one combined writer instead of two exclusive ones:**
- Replace the `apply-dialogue.ts:26` "narration present means unchanged" exit with a merge. Narration placements and dialogue placements live together in `background_sounds`.
- Narration placements go at their windows (`start = window.start`) and are **not** whole-clip mutes. During each window the original audio is muted with the processor's existing `mute_ranges`, so MiniMax's ambient bed returns afterwards.
- The dialogue job ignores the narration windows when matching speech. Its transcript should have no speech there, because MiniMax was told no one speaks. If it does find speech there, that is reported (see risks) and never mapped to a character.
- Re-runs are idempotent: existing placements are kept by sound id, and nothing is bought again.

**Subtitles:**
- Narrator cues come from ElevenLabs word timings, offset to the window.
- Dialogue cues come from today's dialogue timing.
- `server/subtitles.ts` merges both, sorted by time.

**Tests:**
- Prompt stripping: no `<n>` text ever reaches MiniMax. This is a hard assertion.
- No narrator sample and no narration words reach MiniMax for narration or mixed clips.
- Combined placements and mute ranges are correct.
- Idempotent re-apply.
- Subtitle merge order.
- Dialogue matching ignores the windows.

- Passages: split points fall between words; slices add up to the recording; regenerating a clip keeps its window; editing a passage lists exactly the affected clips.
- Saved takes: switching voice A → B → A buys B once and reuses A; the same words and voice never buy twice; changing one word buys a new take.
- Fitting: the choice of natural speed, speed-up or "ask the user" at the limits; one factor across a whole passage; subtitles scaled; processor `tempo` keeps pitch and the expected length (pytest with a synthetic tone).
- Merge: slices across clips line up with no gap or overlap greater than one audio frame.

**Verification (paid, ask first):**
- A handful of renders comparing how still mouths stay in narration windows for different shot types.
- One passage running across a dialogue clip, a cutaway and another dialogue clip, merged. Listen for clicks or gaps at the cuts.
- A listening test of one narration line at 0.9, 1.0, 1.1, 1.15 and 1.2 speed, to set the fit limit. This one is free: it reuses a saved take.
- Record results in this README, and tighten the Director's shot rules based on them.

### Phase 3: one Story project type

**Goal:** the new-project form has a single "Story" choice.

- **New-project form (`studio-forms.tsx`):**
  - One text box that accepts an idea, a book passage or a narration script.
  - Optional book-file upload, as today.
  - Optional narrator voice.
- **New column value:**
  - New projects save `project_kind = 'story'`.
  - `scene`, `idea` and `narration` remain valid for old projects. The project list keeps showing them as before (`projects-view.tsx`).
- **Agent classification:** the agent's first planning step labels the input as `narration_script`, `book_passage` or `idea`, which drives the faithfulness rules in Phase 1. The label is stored on the planning job for debugging.
- **Old narration projects:** their whole-script ElevenLabs flow (`prepareNarrationPlan`) stays as it is. There is no forced conversion.

## 6. UI plan

**Rule for the UI (owner direction, 2026-12-14):** add as little as possible. Clip cards, the Clips tab layout, Generate full story and Merge videos stay as they are. New controls appear only where a choice is genuinely needed (the narrator voice, a narration section's voice, and the speed-or-re-render choice), and they reuse existing components.

### 6.1 Screens at a glance

| Screen | Component | Change |
|---|---|---|
| New project dialog | `studio-forms.tsx` | Three type buttons become one story form. |
| Story tab: "Your story" panel | `project-studio-view.tsx` | Narrator voice shown for every story; one "Plan story" button. |
| Story tab: settings panel | `project-studio-view.tsx` | Unchanged, except one hint text. |
| Narration cost approval | `studio.tsx` (`askNarrationConsent`) | Reused; lists narration sections instead of one script. |
| Clips tab and clip cards | `project-studio-view.tsx` | **Unchanged.** |
| Clip editor | `clip-editor.tsx` | A **Narration** box, only on clips that have narration. |
| Update prompt review | `clip-editor.tsx` / Director review | Warning when a rewrite drops paid audio or changes narration length. |
| Clip player | `clip-video-editor.tsx`, `playback-settings.tsx` | Soundtrack selector only where there is dialogue; one new status message. |
| Sounds tab timeline | `sound-timeline.tsx` | Narration slices shown but not draggable. |
| Projects list | `projects-view.tsx` | New projects labelled "Story"; old labels kept. |

### 6.2 New project dialog (`studio-forms.tsx`)

**Today:** three buttons (Book scene, Original idea, Narration) change the text box's label and placeholder, show a book upload for book scenes only, and show `NarrationSettings` for narration only.

**New:**
```
┌ Every film starts with a story. ─────────────────────────────┐
│ Project name      [ Give your story a name               ]   │
│ Your story        [ Paste an idea, a chapter from your book, ]│
│                   [ or a narration script — or a mix.        ]│
│                   [ Upload .txt / .md ]                       │
│ Narrator voice    [ ElevenLabs voices ▾ ]  (optional)         │
│                   You can choose this later in the Story tab. │
│ Frame shape · Quality · Style        (unchanged)              │
│                                   [ Create project ]          │
└───────────────────────────────────────────────────────────────┘
```
- **No type buttons.** The project saves as `project_kind = 'story'` (Phase 3).
- **Text box:** label "Your story". The placeholder names all three uses. The 50,000-character limit is unchanged.
- **Book upload:** available for every story (today it is book-scene only).
- **Narrator voice:** `NarrationSettings` filtered to ElevenLabs voices (`engine: "elevenlabs"`). Optional; empty is allowed.
- **ElevenLabs unavailable** (credit guard closed): the picker shows the existing `ELEVEN_UNAVAILABLE` message, and the project can still be created.
- **Removed for story projects:** the narration-only "motion adapter off" special case. Narration-only clips are handled per clip at render time (section 4.1).

### 6.3 Story tab: "Your story" panel (`project-studio-view.tsx`)

**Today:** a kind badge ("Narration", etc.); the label switches between "Narration prompt" and "Your scene"; `NarrationSettings` only for narration projects; the plan button label comes from `narrationPlanActionLabel`.

**New:**
- **Kind badge:** none for Story projects. Legacy projects keep theirs.
- **Field label:** "Your story".
- **Narrator voice:** `NarrationSettings` below the text box for every Story project, titled "Narrator voice", with the hint: "Used for narration unless a section picks another voice."
- **Plan button:** "Plan story" ("Update story plan" once clips exist). It no longer depends on project kind.
- **Narration with no narrator chosen:** planning still works. A notice under the button reads: "Your plan has narration. Choose a narrator voice before generating those clips." Narration-only clips refuse to render until a voice is chosen, with the same message style as `narrationAudioError`.

### 6.4 Narration cost approval (reuses `askNarrationConsent` in `studio.tsx`)

**Today:** before buying a narration project's script, an in-app dialog shows characters and credits, and the user approves.

**New:** the same dialog, shown after planning when the plan contains narration:
```
┌ Approve narration ───────────────────────────────────────┐
│ Your plan has 4 narration sections (612 characters).     │
│  • 2 are already saved — free                            │
│  • 2 are new — about 1,300 ElevenLabs credits            │
│ Nothing is bought until you approve.                     │
│                         [ Not now ]  [ Approve ]         │
└──────────────────────────────────────────────────────────┘
```
- **Saved sections** (section 4.6) are counted as free.
- **"Not now"** keeps the plan. Narration clips show "Narration not recorded yet", and dialogue-only clips can still render.
- **Approve** records every new section, each once, then fits slices (section 4.5).

### 6.5 Story tab: settings panel

Unchanged: frame shape, quality, generation speed, soundtrack, subtitles, and clip numbers in the merged video.

- **Soundtrack hint:** "Applies to dialogue. Narration always uses ElevenLabs."
- **"Apply playback settings to all clips":** removed 2026-12-15. Clips follow the story settings as they change.

### 6.6 Clips tab and clip cards

**Unchanged** (owner decision): no type badges, no passage markers, no extra narration text on cards. Generate full story, Add clip, the reference library button and Merge videos stay as they are.

### 6.7 Clip editor (`clip-editor.tsx`)

**Header, continuity toggle, references, duration, quality and prompt editing are unchanged.** The only addition is a Narration box, which appears only on clips that have narration lines.

```
┌ Narration ───────────────────────────────────────────────┐
│ "Three weeks later, the shop was empty."                 │
│ Voice  [ Narrator — Rachel (project default) ▾ ]  ▶ Play │
│ Saved — free                                             │
│ Continues into clips 5 and 6.        (only if it spans)  │
└──────────────────────────────────────────────────────────┘
```
- **Words are read-only here.** They change through the normal Update prompt flow, like every other line.
- **Voice dropdown:**
  - The project narrator (default).
  - Other ElevenLabs narrator voices (the existing `NarrationSettings` catalogue).
  - The characters' ElevenLabs voices, labelled "Grace (inner voice)".
- **Cost label** under the dropdown: "Saved — free" or "New take — about N credits".
- **Play** uses the existing `ClipNarrationAudio` player, extended to play this clip's slice of a passage.
- **"Continues into…" / "Continues from…":** one plain sentence, shown only when the passage spans clips. Changing the voice here changes it for the whole passage, and the sentence says so.
- **When there are several narration sections in a clip:** one box per section, in order.

**Changing a section's voice:**
1. Pick a voice. The cost label updates.
2. Choose **Use this voice**. If the take is new, the cost dialog (6.4) asks first. If it is saved, nothing is bought.
3. The result appears in the box:
   - **Fits:** "Ready".
   - **Fitted:** "Sped up 8% to fit" (or "Slowed 6%").
   - **Too far off (more than about 15%):** a dialog asks:
     ```
     ┌ This voice is 22% longer than the space for it ─────────┐
     │ [ Squeeze to fit — will sound 22% faster ]              │
     │ [ Re-render clips 4 and 5 to make room ]                │
     │ [ Cancel — keep the previous voice ]                    │
     └─────────────────────────────────────────────────────────┘
     ```
     "Re-render" uses the normal generation flow and cost. Nothing happens until the user picks.
4. The clip's playback refreshes with the new narration, using the existing "Preparing playback…" handling.

**Duration:**
- **Narration-only clips:** duration is locked to the narration slice, using today's narration lock UI ("Why duration is locked").
- **Dialogue and mixed clips:** unchanged.

### 6.8 Update prompt review

**Today:** the user describes a change, chooses Update prompt, and reviews the result.

**New, in the same review:**
- **Paid audio dropped:** if the rewrite removes narration or dialogue that was already bought, a warning says: "This change drops narration already recorded ('Three weeks later…'). It stays saved and is free if it comes back."
- **Narration length changed:** if the rewrite changes narration words, the review shows the cost line (saved or new), and the fit result once known, like 6.7 step 3.
- **Switching a clip between dialogue and narration** is done here in plain words ("make this just the narrator over the empty shop"). There is no switch control.

### 6.9 Clip player and Sounds tab

**Soundtrack selector** (`playback-settings.tsx`):
- **Narration-only clips:** hidden, as for narration projects today.
- **Dialogue and mixed clips:** shown. "MiniMax" keeps MiniMax's own dialogue voices, but narration is still added, because narration is ElevenLabs only.

**Status lines under the player** (existing style, like "Refining sound…"):
- "Recording narration…" while a new take is bought.
- "A character speaks during the narration. Regenerate this clip." when the dialogue job finds speech inside a narration window.

**Sounds tab timeline** (`sound-timeline.tsx`): narration slices are shown as locked rows labelled "Narration". Their timing comes from the passage, so they can't be dragged. The volume control is kept.

**Subtitles:** narrator and dialogue cues appear together in the existing subtitle editor, sorted by time. No new UI.

### 6.10 Projects list (`projects-view.tsx`)

- New projects are labelled **"Story"**.
- Old projects keep "Book scene", "Original idea" or "Narration", and open with today's behaviour.

### 6.11 Messages (new text, existing components)

| When | Message |
|---|---|
| Narration clip, no narrator chosen | "Choose a narrator voice in the Story tab before generating this clip." |
| ElevenLabs unavailable | Existing `ELEVEN_UNAVAILABLE`. Dialogue-only clips can still render. |
| Narration not approved yet | "Narration not recorded yet. Approve it from the Story tab." |
| Speech found in a narration window | "A character speaks during the narration. Regenerate this clip." |
| Fit applied | "Sped up N% to fit" / "Slowed N% to fit". |

### 6.12 What ships in which phase

| Phase | UI |
|---|---|
| 0 | None. |
| 1 | Narrator voice for every story (6.3). Cost dialog listing sections (6.4). Narration box with words, Play and project voice only (6.7). Soundtrack hint (6.5). Duration lock for narration-only clips. Update prompt warning for dropped paid audio (6.8). |
| 2 | Voice dropdown per section, with saved/new cost (6.7). Fit results and the squeeze-or-re-render dialog. "Continues into…" sentence. Locked narration rows in the Sounds tab. Speech-in-narration status line (6.9). |
| 3 | One story form in the new-project dialog (6.2). "Story" label in the projects list (6.10). |

### 6.13 UI tests

- **New project dialog:** no type buttons; upload available; narrator optional; creating without ElevenLabs works.
- **Narration box:** shown only for clips with narration; cost label switches between saved and new; voice change runs the consent → fit → refresh order; the over-limit dialog appears only above the limit.
- **Clip cards:** render exactly as before. This is a snapshot test against today's markup.
- **Legacy projects:** narration, book scene and idea projects render today's controls.

## 7. Guide page plan (`/guide`)

The public Prompt Guide (`src/app/guide/`) is built around three project types today. Users also copy it into their own AI chat with **Copy guide for AI**. It must change in step with the app, or it will teach people a form that no longer exists.

### 7.1 Files

| File | What it holds | Change |
|---|---|---|
| `src/app/guide/page.tsx` | Hero, limits cards, "The Three Story Types", one section per type, references, tips. | Rewritten around one Story (7.4). |
| `src/app/guide/copy-guide-button.tsx` | `GUIDE_TEXT`, the plain-text guide copied for AI assistants. Tells the AI which project type and field to paste into. | Rewritten (7.5). |
| `src/app/guide/sticky-jump-bar.tsx` | Jump links: Limits, Original idea, Narration, Book scene, References, Tips. | New section list (7.4). |
| `src/app/guide/copy-block.tsx`, `guide.module.css` | Copyable example blocks and styles. | Reused; no change expected. |
| Links to `/guide` (`landing-nav.tsx`, `landing-footer.tsx`, `workspace-sidebar.tsx`) | — | Unchanged. |

### 7.2 What is out of date once the plan ships

- **"The Three Story Types"** and the per-type sections: there will be one Story.
- **Original idea rule** "Write 'No narrator, no voice-over' unless you want narration (use the Narration project type)": narration becomes part of any story.
- **Narration rule** "Describe the NARRATOR VOICE at the top. This is used to generate the ElevenLabs audio": the voice is picked from ElevenLabs voices in the app (narrator picker and per-section voice). Text can still set the **tone** of a line, but not choose the voice. Before rewriting, verify what the current narration flow actually does with this text.
- **Narration rule** "Quoted dialogue in the prose becomes character speech overlaid on the narration": in a Story, quoted lines become on-screen dialogue (lip-synced), never overlaid on narration. Narration and dialogue take turns (section 4.3).
- **`GUIDE_TEXT`** "HOW TO RETURN THE FINISHED PROMPT": it tells the AI to choose one of three types and fields. There will be one field, "Your story".

### 7.3 When each part changes

| Phase | Guide change |
|---|---|
| 0 | None. |
| 1 | Only if Phase 1 lets existing Book scene and Original idea projects mix in narration. Add a short "Adding narration" note to those sections, with the narrator line format (7.6), and remove the "No narrator, no voice-over" rule. Otherwise no change. |
| 2 | Add "Mixing narration and dialogue in one clip", "Narration across cuts" and "A character's inner voice" (7.4 sections 4–6). |
| 3 | Full rewrite (7.4), **in the same deploy** as the one-form new-project dialog, so the guide and the form never disagree. |

### 7.4 New page structure (Phase 3)

Jump bar: **Limits · Your story · Dialogue · Narration · Mixing · Inner voice · References · Tips**.

1. **Hero.** "How to write a ClipWeave story". It says: paste an idea, a book passage, a narration script, or a mix, into **Your story**, and the agent decides which moments are dialogue and which are narration. Keep the **Copy guide for AI** button.
2. **Limits cards**, keeping:
   - 50,000 story characters
   - 60 clips
   - 9 reference images
   - 11 s clips with at most 44 spoken syllables of dialogue

   And adding:
   - **"Narration inside a dialogue clip: one sentence (about 3–4 s)"**
   - **"Narration-only clips: up to 10 s each; longer narration continues into the next clip"** (today's beat limit)
3. **Your story: what the agent decides.** Replaces "The Three Story Types":
   - A narration script or quoted speech is kept **word for word**.
   - A book passage keeps its events and quoted lines; its narration passages become narrator lines.
   - A short idea is written out in full.
   - You don't pick a type. To steer it, say so in the text ("Keep my narration exactly as written").
4. **Dialogue.** The current Original idea rules, kept: the CHARACTERS block, distinct voices, quoted lines with speaker and emotion, steady two-shots, the 44-syllable cap, and splitting at sentence breaks. Remove the "No narrator" rule.
5. **Narration.**
   - Mark narrator lines with `NARRATOR:` (format in 7.6), or write prose and let the agent decide.
   - The narrator's voice is chosen in the app from ElevenLabs voices, in the Story tab and per narration section.
   - Narration is never spoken by the video model, so no lips move to it.
   - Describe what the camera shows **during** narration: silent action, places, objects, people listening or turned away.
6. **Mixing narration and dialogue.**
   - The worked example from section 4.3 / 4.5: dialogue, then a narrator line over a quiet shot, then a cutaway.
   - **Rules:**
     - Narration and dialogue take turns and never overlap.
     - Narration goes at the start, in a pause, or at the end of a clip.
     - Narration longer than one sentence continues into its own clip ("cutaway").
     - Narration can continue unbroken across cuts.
7. **Inner voice.** A character thinking in their own voice while their lips stay still, with the `GRACE (thinking):` format. It uses the character's ElevenLabs voice, chosen per section in the app.
8. **Reference images.** Unchanged, plus one line: use `@handles` in the visual description of narration-only shots too.
9. **Writing tips.** Current tips kept, plus:
   - "During narration, describe silent action: lips stay closed."
   - "Short narration lines fit better than long ones."
10. **Older projects (collapsed).** "Book scene, Original idea and Narration projects created before [date] keep working as before." Keeps today's per-type rules, so people editing old projects still have them. Remove it once few old projects are being edited.

### 7.5 Copy guide for AI (`GUIDE_TEXT`)

Rewrite the plain-text guide to match:
- **HOW TO RETURN THE FINISHED PROMPT:**
  - "Create a Story project and paste the block into 'Your story'."
  - Keep the rule of one fenced plain-text block with comments outside it.
  - Remove the three-way type choice.
- **LIMITS:** as in 7.4 point 2.
- **LINE FORMATS** (7.6), with one short example of a mixed clip.
- **RULES:**
  - Narration and dialogue never overlap.
  - Narration inside a dialogue clip is one sentence.
  - Longer narration continues into a narration-only clip.
  - Describe silent visuals during narration.
  - Keep exact words when the user gives a narration script.
- **Do not** ask the AI to describe the narrator's voice to choose it. Tone cues in brackets are fine.
- **REFERENCE IMAGES:** unchanged.

### 7.6 Line formats the guide teaches

These must match what the Director is instructed to read, so the guide and the agent agree:

```
NARRATOR: Three weeks later, the shop was empty.
GRACE (angry): "You want the chair back? After everything?"
GRACE (thinking): He laughed like nothing could ever go wrong.
```

- `NARRATOR:` means a narrator line: the narrator voice, never lip-synced.
- `NAME (emotion): "…"` means on-screen dialogue, as today.
- `NAME (thinking):` means an inner-voice line: that character's ElevenLabs voice, lips still.
- Plain prose is allowed. The agent decides what becomes narration.

### 7.7 Keeping the guide honest

- **The guide's examples become Director test fixtures.** Planning each example must produce the expected line types: narrator lines kept word for word, dialogue lines, and inner voice. If the Director's rules change, the guide test fails until the guide is updated.
- **A plain-text test** checks `GUIDE_TEXT` mentions only "Your story" as the destination, and states the same limits as the page.
- **Every claim about voices** (where they're chosen, what the video model receives) is checked against the shipped code before publishing, because the current guide already has at least one claim (NARRATOR VOICE text choosing the audio) that needs verifying.

## 8. Risks and how each is handled

| Risk | Handling |
|---|---|
| MiniMax lip-syncs a character to narration. | Narration in mixed clips is never given to MiniMax. Shot rules keep faces turned away or mouths still during the windows. A paid test in Phase 2 measures how well that works. |
| MiniMax still makes someone talk during a narration window. | Original audio is muted for that window. The dialogue job flags speech found there, and the clip shows "a character speaks during narration; regenerate". It is never mapped to a character. |
| Narration doesn't fit the window. | The audio is bought before rendering and its real length is used. If it is too long, the line becomes a narration clip. |
| Buying speech twice. | Credit guard, deterministic sound ids, and the paid-conversion retry guard are all kept. A rewrite that changes a clip's lines never rebuys automatically. |
| Old projects or open tabs break. | Null `voice_mode` falls back to the project type. Writes are sent only when changed, as with `merge_clip_numbers`. The migration goes before the website. |
| Only three audio references fit MiniMax. | Story projects never send a narrator sample, so all three slots stay for characters. |
| Narration across a cut has a click or gap at the join. | One recording, split at pauses, short fades at inner edges, and a merge test that measures the join. |
| A voice change re-buys speech already paid for. | Takes are saved and found by words + voice + model + settings, as `narration-audio.ts` does today; switching back is free. |
| Squeezed narration sounds rushed. | About a 15% limit, tuned by a listening test; beyond it the user decides between squeezing and re-rendering. One speed factor per passage, so pace never jumps at a cut. |
| A passage edit silently breaks other clips. | Every slice is tied to its passage. Editing lists the affected clips and marks them for re-render before buying anything. |
| Old native-narration projects (13 today). | They keep working unchanged. Story projects only offer ElevenLabs narrators. |
| The agent rewrites a narration script the user wanted exact. | Faithfulness rule, plus a planning test that a narration-script input keeps every word. |
| Many touch points (about 30 files). | Phase 0 is mechanical and fully table-tested before any behaviour changes. |

## 9. Test and deploy checklist (every phase)

- [ ] Website: `npx tsc --noEmit`, the Dockerfile deploy-gate test list, and new unit tests.
- [ ] Processor (Phase 2 only, if `mute_ranges` handling changes): `pytest` in `fastapi_video_procrossing_backend`.
- [ ] Apply the migration to production **before** pushing the website.
- [ ] Deploy workflows: "Deploy — Website to VPS" (and "Deploy — Video Processor" if touched).
- [ ] Live check on a test project.
- [ ] Ask the owner before any paid renders or ElevenLabs purchases.
- [ ] Update the guide page and `GUIDE_TEXT` for that phase (section 7.3), and run the guide fixture tests.
- [ ] Update this README's status and the affected READMEs (`frontend/README.md`, `src/lib/server/README.md`, `src/app/api/README.md`), bumping their `Last updated` dates.

## 10. Open questions for later

- Should narrator lines in mixed clips get their own volume or ducking settings, or reuse the narration clip defaults (volume 0.95)?
- Once Phase 3 is live, should old book scene and idea projects be relabelled "Story"? Their behaviour is identical, so this would be cosmetic only.
