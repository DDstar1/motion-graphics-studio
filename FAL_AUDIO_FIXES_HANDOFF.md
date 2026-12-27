# fal audio migration: fixes needed before push

The migration and the $2 balance gate are written but **uncommitted** in this working tree.
Do not push until these are fixed: a push to `master` deploys to production.
Paths are under `frontend/`.

## Must fix

1. **Balance gate uses a wrong URL** (`src/lib/server/fal-audio.ts`, `falBalance`).
   Any failure returns 0, so "Animated backgrounds" would be off for everyone.
   - Use `GET https://api.fal.ai/v1/account/billing?expand=credits`, header `Authorization: Key <key>`.
     Balance is `credits.current_balance`.
   - The current `FAL_API_KEY` gets HTTP 403 there. Read an optional `FAL_BILLING_KEY`
     (permission `billing:usage:read`), falling back to `FAL_API_KEY`.
   - If the balance can't be read, return `null`, log it, and do not block.
   - Update the callers in `api/motion-graphics/state/route.ts` and `render/route.ts`.
   - The user must create that key and add it to the server env, or the gate does nothing.

2. **Word timings have zero length** (`src/lib/server/narration-audio.ts`, `whisperWordsToNarration`).
   fal returns `chunks: [{ text, timestamp: [start, end] }]`. For a one-word chunk `step` is 0,
   so `end` becomes `start`. Use `step = (end - start) / words.length`.
   Drop the `words` response field (fal does not send it) and allow `chunks: null`.
   The test fixture in `tests/narration-upload.test.mjs` uses `words`, which hid this; switch it to `chunks`.

3. **Word matching can skip large parts of the script** (same function, TTS path).
   `indexOf` drops words Whisper writes differently ("20" for "twenty") and can jump far ahead on short words.
   Export `timeSubtitleScript` from `src/lib/subtitles.ts` and use it to time the approved script.
   Then derive `from`/`to` from the script, with leading and trailing punctuation trimmed
   (`narrationBeats` looks for punctuation between words).

4. **ElevenLabs and cloned voices are still listed but cannot work** (`src/lib/server/narration-catalog.ts`).
   `createNarrationAudio` sends every voice ID to Kokoro.
   - List only the `kokoro:*` voices; reject other IDs with "Choose a new narrator voice".
   - This also affects `clip-narration.ts` and `narration-plan.ts`, which call `createNarrationAudio`
     with the project's saved `elevenVoiceId`.
   - Update `tests/narration-catalog.test.mjs`, which expects ElevenLabs voices.

5. **Legacy voice ID stays selected** (`src/components/motion-graphics-project.tsx`, around lines 162 and 187).
   A saved ElevenLabs ID is kept even though it is not in the list. Pick a listed voice for new
   generation, without making an already prepared plan unrenderable.

6. **Unchecked "Animated backgrounds" is still sent as on** (same component).
   Compute `animateScenes && state.animatedScenesAvailable !== false` and use it in the prepare and
   render request bodies and in `PipelineProgress`, not only in the checkbox.

7. **WAV and FLAC are saved as `.mp3`** (`src/lib/server/motion-graphics.ts`).
   ACE-Step returns WAV and MMAudio returns FLAC. Transcode to real MP3 with `ffmpeg-static`
   before upload (helper next to `normalize-background-audio.ts`).

## Smaller

- `fal-audio.ts`: treat HTTP 403 (exhausted balance) as a confirmed rejection, and don't put fal's
  response body in the user-facing error; log it instead.
- `narration-audio.ts`: remove the no-op `modelKey` ternary.
- `sound-paths.ts`: add `source.wav` to the narration files removed on eviction.
- UI labels still say ElevenLabs: `narration-settings.tsx`, `clip-narration-audio.tsx`.
- Kokoro voices have no preview sample.
- Music tags are just the visual direction; add fixed tags such as "instrumental, background, soft".
- Add `FAL_BILLING_KEY` to `.env.example`.

## Checks

- Verified against fal's schemas: Kokoro takes `prompt`, `voice`, `speed`; Whisper, ACE-Step and
  MMAudio request fields are correct.
- No real fal generation has been run yet. Do one end-to-end narration and render.
- Run the whole suite (`node --test tests/*.test.mjs`). Many files fail; compare with a clean
  checkout of `HEAD` to see which failures are new.
- `npm run build` has not been run. It had dependency resolution failures before this change.
- Don't commit `frontend/.baseline` (temporary comparison checkout) if it still exists.
