# Handoff: make cheaper fal audio the default in Weavemotion

## Current narration choice

The owner subsequently selected **ElevenLabs Turbo v2.5 through fal**, with 22 selectable presets. See [the Turbo narration implementation](docs/TURBO_NARRATION.md). The cheaper-provider table and Kokoro instructions below are the historical plan, not the current generated-voice default.

## User request and scope

The owner wants users to get the cheaper audio options through fal instead of depending on exhausted ElevenLabs credits. Implement this in Motion Studio first: generated narration, transcription of uploaded narration, background music, and sound effects. Keep the existing user journey and automatic audio reuse.

Status update: the initial migration is committed in `20ac2d1`, and the follow-up implementation is described in [FAL_AUDIO_FIXES_HANDOFF.md](FAL_AUDIO_FIXES_HANDOFF.md). The remainder of this document is the original plan; consult that implementation handoff for completed work, tests and remaining scope. A separate promotional ad was generated outside the app using Kokoro, and its later music/effects were reused from the owner's existing ElevenLabs/R2 catalogue. Those local ad scripts and files are not the app integration and are not dependencies for this work.

Start by reading `frontend/AGENTS.md`, the applicable installed Next.js docs, [audio lifecycle fixes](docs/AUDIO_LIFECYCLE_FIXES.md), and the historical [narration handoff](NARRATION_AUDIO_HANDOFF_README.md). This document supersedes the historical handoff's choice of ElevenLabs as the default for these four Motion Studio tasks, but preserves its storage, ownership, and recovery requirements. Do not migrate unrelated story/dialogue/cloning flows accidentally.

## Provider decisions

Reuse a suitable, verified, owner-scoped R2 recording before generating anything. A reusable ElevenLabs recording does not need to be regenerated merely because new requests use fal.

| Task | New default model ID | Integration note | Observed public list price |
| --- | --- | --- | --- |
| English narration | `fal-ai/kokoro/american-english` | Start with `af_heart`; offer only voices supported by the endpoint | $0.02 / 1,000 input characters |
| Transcription / word timings | `fal-ai/whisper` | Word chunks; normalize recordings before submission | Price not reliably verified; confirm before enabling paid usage |
| Instrumental background music | `fal-ai/ace-step` | Use instrumental lyrics control, not a sung narration | $0.0002 / generated second |
| Short standalone SFX | `fal-ai/mmaudio-v2/text-to-audio` | Text-only endpoint; no video prerequisite | $0.001 / generated second |

Sources:

- https://fal.ai/models/fal-ai/kokoro/american-english
- https://fal.ai/models/fal-ai/whisper
- https://fal.ai/models/fal-ai/ace-step
- https://fal.ai/models/fal-ai/mmaudio-v2/text-to-audio
- Schemas: `https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=<model-id>`

These are observed advertised prices, not verified account charges or guaranteed future prices. Confirm model availability, current billing units, minimums, commercial terms, and actual output quality during rollout. Whisper's public page displayed `$0 per compute second`; do NOT interpret that display as a verified free service or enter zero into cost controls.

For comparison, fal's ElevenLabs Music page listed $0.60/output minute rounded up, and ElevenLabs SFX V2 listed $0.002/output second. Routing the same premium model through fal does not inherently make it the cheapest choice.

Illustrative cost for 641 characters, 44 seconds of music, and six 1.5-second effects: Kokoro $0.01282 + ACE-Step $0.0088 + MMAudio $0.009 = approximately **$0.03062 plus transcription**, subject to billing minimums. The prior 44-second Kokoro demo successfully generated eight speech segments; the roughly 1.3-cent speech figure was a rate calculation, not a billing receipt. ACE-Step, MMAudio and Whisper schemas were inspected, but they have not yet been end-to-end tested in the app.

Do not automatically fall back to a more expensive ElevenLabs model. Keep any legacy/premium option explicitly configured and separate; never silently buy both providers after an uncertain response. No GPU rental or self-hosted Qwen deployment is required for this migration.

## Where to work

All paths below are relative to the repository root.

| Current file / area | What to change or preserve |
| --- | --- |
| `frontend/src/lib/server/narration-audio.ts` | `createNarrationAudio`, `transcribeVoiceover`, `NarrationManifest`; currently ElevenLabs TTS/alignment and Scribe |
| `frontend/src/lib/server/narration-catalog.ts` | Current voice list is tied to ElevenLabs availability and IDs; introduce provider-aware Motion Studio voices |
| `frontend/src/lib/server/motion-graphics.ts` | `generateBackgroundAudio`; current direct ElevenLabs music/SFX fetches and catalogue reuse; source-generation audio guidance |
| `frontend/src/lib/server/motion-graphics-worker.ts` | Packages local audio assets into rendering; preserve the existing `BackgroundAudio` file contract |
| `frontend/src/app/api/motion-graphics/prepare/route.ts` | Voice validation, uploaded/generated narration branch, errors and credit checks |
| `frontend/src/app/api/motion-graphics/narration-upload/route.ts` | Preserve authenticated upload, limits and normalization |
| `frontend/src/app/api/motion-graphics/state/route.ts` | Preserve persisted narration/voice selections and busy-state reconciliation |
| `frontend/src/app/api/motion-graphics/render/route.ts` | Preserve preparation/progress/error cleanup and render options |
| `frontend/src/components/motion-graphics-project.tsx` | Voice choices, upload UI, provider-neutral error messages and generation lock |
| `frontend/src/lib/server/audio-catalogue.ts` | Automatic brief-based music/SFX lookup and owner isolation |
| `frontend/src/lib/server/eleven-receipts.ts`, `eleven-cleanup.ts` | Existing ElevenLabs-specific journals and deletion; do not mislabel fal jobs as ElevenLabs history |
| `frontend/src/lib/server/normalize-background-audio.ts`, `video-storage.ts`, `sound-eviction.ts` | Actual duration/format, private R2 durability and protected sound-library eviction |
| `frontend/src/lib/server/elevenlabs-budget.ts` | Must no longer gate fal-only tasks; retain for actual ElevenLabs calls |

`@fal-ai/client` is already installed in `frontend/package.json`. The app already uses `FAL_API_KEY` and fal's queue for animated scenes in `generateSceneVideos`. Review that implementation, but do not copy its polling loop into every new task or alter the existing image/video models as part of this migration.

## Suggested implementation sequence

### 1. Add a shared fal audio adapter and durable job records

Create a server-only adapter (for example `frontend/src/lib/server/fal-audio.ts`) and a provider-neutral audio job/receipt layer. Use `FAL_API_KEY` only on the server; do not introduce a browser-exposed key. Give each task an explicit, allowlisted provider/model/voice and bounded input/output schema.

Prefer a queued request with persisted `request_id`, status URL, result URL and logical operation key. A process restart, browser refresh, route timeout or streaming disconnect must resume the existing request rather than submit it again. Use a database uniqueness constraint and an atomic claim/lease before submission. A stable seed alone is not billing idempotency. Treat a submission timeout without a confirmed rejection as an uncertain purchase requiring reconciliation, not an automatic retry. Do not rely on an SDK automatically resubmitting POST requests without verifying its retry behavior.

Store provider identity, model/version, operation, owner/project/sound IDs, input identity, voice/language/settings, request ID, state, normalized duration, actual format, R2 outputs, checksums, and estimated/actual cost where available. Distinguish TTS completion from the subsequent timing job so failure of transcription does not repurchase speech. Recover output persistence failures without generating again.

Choose additive migrations or an explicitly versioned generalization. The current ElevenLabs receipt schema/cleanup assumes ElevenLabs history IDs. Do not put fal request IDs into `provider_history_id`, do not route fal records into ElevenLabs DELETE, and do not break recovery of existing ElevenLabs receipts. Model/provider must be part of new deterministic operation/cache identities so an old ElevenLabs voice ID cannot accidentally match a Kokoro request.

Use bounded download sizes and timeouts, schema validation, safe provider URL handling, sanitized errors, and existing authorization checks. Refresh a private R2 signed input URL if it expires before the job reads it; avoid public uploads of users' narration. Keep queue URLs and signed media URLs out of public logs. Configured API access and a funded fal balance must be verified independently.

### 2. Migrate uploaded narration transcription first

Submit the existing normalized recording to `fal-ai/whisper` with:

```json
{
  "audio_url": "<short-lived signed URL for the authorized normalized recording>",
  "task": "transcribe",
  "chunk_level": "word",
  "diarize": false
}
```

Only set `language` when known; otherwise let detection operate. Word output is needed for scenes/captions, not just the transcript string. Inspect and validate the actual result schema and map its timestamp chunks into the app's `NarrationWord` shape and `NarrationManifest` contract. Require finite, ordered timings within the measured audio duration, usable text, and nonempty speech. Handle silence and unsupported language clearly. Never fabricate evenly spaced timestamps as the production sync solution.

Keep the user's original recording as the final voice-over. This path transcribes it; it does not regenerate their voice. Preserve OGG acceptance through the current normalization path because Whisper's advertised raw format list does not include OGG. Preserve the current 25 MB / five-minute upload bounds and owner checks. No new one-minute video cap: that earlier idea was withdrawn.

An empty ElevenLabs balance must not prevent this fal transcription. If fal is unavailable or unfunded, retain the recording and let the user retry transcription later; do not delete it or say uploading solves transcription when no transcription service is available.

### 3. Migrate generated narration to Kokoro plus word timing

The endpoint accepted the following shape in the successful demo:

```json
{
  "prompt": "<spoken narration text>",
  "voice": "af_heart",
  "speed": 1.02
}
```

It returned `audio.url` (with format metadata). Copy the result to owned R2 immediately, validate it, normalize it, and obtain duration from the actual audio. Do not retain temporary fal URLs as permanent project media.

Kokoro's inspected endpoint returns audio, not ElevenLabs character alignment. Obtain word timings using the fal Whisper adapter on that saved audio, then build the existing narration manifest. Keep the user-approved script as the canonical script; compare the recognized transcript against it with sensible punctuation/number/pronunciation normalization. Treat material omissions or mismatches as errors to review, not permission to silently rewrite the script. Avoid blindly applying ElevenLabs delivery cues or `[emotion]` tags to Kokoro; the model may speak them aloud.

For long scripts, test model bounds first, split at natural sentence boundaries when needed, persist each chunk, concatenate in order, and offset timestamps by measured chunk lengths including intentional pauses. Do not restart successful chunks when a later chunk fails. Verify the voice remains consistent and budget the added timing cost.

Expose a provider-qualified voice ID (for example `kokoro:af_heart`) and resolve it to the adapter's allowlisted voice server-side. Do not send an ElevenLabs UUID to Kokoro or relabel a custom ElevenLabs clone as the same Kokoro voice. Initially this endpoint is American English; either implement separately tested language-specific endpoints or show a clear supported-language message. Do not silently drop non-English content.

Kokoro availability must be independent of `elevenNarrationAvailable`, ElevenLabs voice fetching, and ElevenLabs credit reservations. Preserve old projects and their stored media/voice IDs. Existing unrelated ElevenLabs dialogue/cloned-voice features can remain on their current provider.

### 4. Migrate background music and SFX, retaining automatic reuse

Keep `generateBackgroundAudio`'s `musicPath` and `{ sceneIndex, path }[]` contract and local renderer asset names so existing packaging keeps working. On a cache miss:

- Music: `fal-ai/ace-step` takes `tags`, `lyrics`, and `duration`. Set `lyrics` to `[instrumental]`, translate the creative direction into suitable genre/mood tags, and leave room for narration. The inspected duration bounds are 5–240 seconds. Handle projects outside those bounds deliberately with validated editing/segmentation; do not change global project limits to fit this model. Confirm the result contains no unwanted singing.
- Effects: use **`fal-ai/mmaudio-v2/text-to-audio`**, with `prompt`, a bounded `duration`, and optionally a negative prompt excluding speech/music for standalone cues. Its inspected duration range is 1–30 seconds; the existing ~1.5-second transition cues fit. **`fal-ai/mmaudio-v2` is a different endpoint requiring `video_url`** and is not a drop-in for pre-render text-only effects.

Read the result schemas instead of assuming every audio model returns the same property. Normalize or transcode to the actual MP3 format expected by the current renderer; changing the file extension does not convert WAV/OGG to MP3. Measure output duration and bound decoded size. Trim/fade intentionally where needed. Store actual duration, original prompt, user-facing brief, mood, instrumental flag, provider/model and owned R2 path. Do not pretend requested duration is measured duration.

Reuse matching owned R2 tracks first, including historical ElevenLabs tracks. Preserve conservative brief similarity, duration requirements, R2 existence checks and owner isolation. Catalogue lookup failure is an operational error, not permission to buy new audio. Recovery must restore missing catalogue entries from durable journals without another paid call. This is automatic platform management: do not add a manual saved-audio panel or ask users to curate the library.

Keep narration, music and effects as independent renderer layers; avoid buying a generated soundtrack containing the same voice-over. Verify the rendered result, not just that an audio file exists. In the promotional demo a music bed became inaudible because its starting gain plus aggressive ducking suppressed it. Use audible, measured speech/music levels, mild bounded ducking if needed, short fades, and stereo-safe mixing. Do not blindly copy demo gains as universal settings; the current source guidance's `volume={0.12}` also needs assessment against normalized inputs.

### 5. UI, accounting and rollout

Use simple provider-neutral copy such as “Preparing narration”, “Transcribing your recording”, “Adding music”, and “Adding sound effects”. Keep the narration-upload option available. Maintain the current full form lock, clear progress, persisted resume, and release on terminal success/failure. Keep existing reference-image brief validation, project permissions, video-version controls and render recovery intact.

Separate app billing/free-render allowances from upstream provider budgets. A fal task must not reserve/settle ElevenLabs credits. Add bounded per-task/per-owner fal cost reservations and reconciliation; include Whisper timing in generated-narration estimates. Handle 402/429/5xx and balance exhaustion without a paid retry loop, duplicate user charge, or automatic premium fallback. Do not assume an existing fal key can read billing endpoints; its billing permission was previously insufficient. Preserve reservation semantics when the provider's final charge is uncertain.

Introduce task-level configuration for staged rollout, using existing environment conventions where possible. Enable the cheaper defaults after representative quality checks. Keep rollback as provider selection for new work; never invalidate saved R2 media or repurchase completed jobs. Retain ElevenLabs cleanup only for legacy sources it can safely identify and verify. Do not invent a fal-history deletion endpoint; check documented retention/deletion behavior independently. Copy/checksum verification and durable linking are required regardless of provider retention.

## Acceptance checks for the implementing agent

Use mocked provider tests for most paths; do not rent GPUs or run repeated paid generations as unit tests. Run a small bounded live check per newly adopted model before enabling it. Record the endpoint, language, measured duration/format, timing coverage and observed cost if available, without logging keys or private signed URLs.

- With `ELEVENLABS_API_KEY` absent or ElevenLabs credits empty, all four fal-default Motion Studio tasks still work when fal is funded.
- Uploaded MP3/WAV/OGG/M4A/FLAC recordings retain their original voice; silence and bad/oversize inputs have useful errors; failed STT preserves the upload.
- Kokoro uses an allowlisted supported voice; word timings match actual playback; long-script chunks resume correctly; old ElevenLabs projects still load.
- Concurrent clicks, refresh, queue timeout, result-download failure and database outage do not submit duplicate paid requests. A completed TTS is reused when only timing needs retry.
- Matching music/SFX reuse performs zero generation calls. Foreign-owner or missing/corrupt R2 assets are rejected. Measured format/duration and prompts are persisted correctly.
- Fal jobs cannot enter ElevenLabs history deletion. Legacy receipt recovery/deletion tests continue to pass.
- Music and effects are actually audible in the exported MP4, narration stays intelligible, stereo downmix does not erase music, and final audio does not clip.
- UI controls stay locked during active work, progress clears after terminal jobs, provider errors are visible, and mobile/desktop flows remain usable.
- App billing is unchanged unless explicitly migrated with tests; fal/ElevenLabs upstream budgets cannot block each other's independent tasks.

Run commands from **`frontend/`**, not the repository root. Existing regression commands to start with:

```bash
node --test tests/eleven-receipts.test.mjs tests/audio-catalogue.test.mjs tests/narration-upload.test.mjs tests/motion-form-lock.test.mjs tests/sound-eviction.test.mjs
npx playwright test e2e/narration-upload.spec.ts e2e/motion-version-player.spec.ts --reporter=line
npm run lint
npm run build
```

Adapt/add provider-adapter, timing, job-idempotency and credit-isolation tests to the implementation. Read Playwright configuration and fixtures before choosing its server/ports; browser binaries and authenticated fixtures depend on the environment. Historical broad-suite failures are not evidence that new tests passed. Document exactly which checks ran and any blockers.

## Completion handoff expected

Update this README with implemented files/migrations, chosen model IDs, actual verified transcription pricing, deployment flags, rollback instructions and validation results. Push the implementation as requested by the owner, and distinguish a successful push from verified production deployment. Never commit API keys, recordings, private account inventories, or generated promotional MP4s into this handoff commit.
