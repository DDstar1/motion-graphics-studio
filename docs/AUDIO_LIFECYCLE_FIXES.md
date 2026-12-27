# Automatic audio linking, reuse, and provider cleanup fixes

This documents the fixes made after reviewing commit `98ee6ce`.

## Intended user experience

The platform handles this automatically. Users do not need to curate a sound library, write briefs, or pick existing tracks. For background music and effects it records a description and the actual generation prompt, checks for a suitable owned recording before buying a new one, and reuses the R2 audio when it fits.

An extra studio catalogue panel was briefly considered, then removed following the user's clarification that management should happen in the background. No extra studio workflow or catalogue-editing endpoint is introduced.

## What was fixed

### Receipt writes and stable identity

The previous migration creates a partial unique index on `idempotency_id`. Its `ON CONFLICT (idempotency_id)` upsert cannot infer that partial index without a predicate and fails with PostgreSQL `42P10`.

`eleven-receipts.ts` now generates a deterministic owner-scoped receipt UUID and upserts on the existing primary key (`id`). It also reuses an older receipt's ID when the same owned operation already exists. Repeated recovery does not reset `provider_deleted` or deletion-attempt state. Catalogue rows also receive deterministic IDs; repeated writes preserve existing descriptions.

This correction uses the existing tables and primary keys; it does not require another database migration. The original three migrations from `98ee6ce` must still be installed. Both new tables were confirmed accessible during the earlier review, but a fresh deployment must check its own schema.

### Provider identifiers and durable R2 journals

Response metadata reads `history-item-id` / `x-history-item-id` separately from `request-id` / `x-request-id`. A request ID is never guessed to be a history ID.

For narration and dialogue, provider identifiers are staged in a private pending R2 journal before postprocessing. Music and effects also stage their identifiers before consuming the generated audio body. Pending journals never authorize deletion.

After final assets are stored, receipt finalization downloads and checks the durable outputs, then saves their byte counts and SHA-256 checksums in the R2 journal. A ready journal is saved **before** attempting the database write. A database failure therefore leaves a recoverable record rather than silently losing the link.

Journal keys:

```
r2:audio/eleven-receipts/<owner>/<deterministic-receipt-id>.json
```

The existing maintenance cron recovers up to 50 journals per page, using a persisted pagination cursor. It can recreate missing receipt records and catalogue briefs without another paid provider request. Automatic recovery does not fabricate missing historical IDs or prompts.

### Verified provider deletion

`eleven-cleanup.ts` sends DELETE directly to the exact known history item. The previous implementation performed GET first and skipped DELETE whenever GET succeeded.

Before deletion, cleanup requires:

1. A ready owner-scoped journal with the matching provider history ID.
2. A nonempty, duplicate-free set of owned R2 paths matching the journal assets.
3. A ready linked sound record and its playback path, when the operation has a sound ID.
4. A fresh read of every required R2 asset, matching its saved byte count and checksum.

An empty path list is a failure, not successful verification. Missing, unreadable, foreign-owner or corrupted copies leave the provider source intact. The required narration assets are the final normalized audio and timing manifest; temporary `source.mp3` and `alignment.json` files are excluded because the normal generation workflow removes them.

Provider HTTP 2xx and an already-missing known item (404) count as success. Other failures retain the source and record an error and attempt count. Processing is bounded to five receipt candidates per sweep and five attempts per record. Reaching the retry limit requires an operator to investigate and reset that record's attempts after fixing the cause.

Provider deletion currently processes TTS and dialogue history items. Music, sound-effect and transcription receipts are recorded, but automatic source deletion for those products is not enabled without a confirmed supported provider-history deletion contract. Voices, models, unrelated history and account settings are never targeted.

### Automatic reuse based on briefs

`audio-catalogue.ts` no longer selects music solely because its duration is similar. It compares meaningful words in the requested sound description against the saved brief and mood/genre metadata, removes generic terms, and requires a conservative similarity threshold. The saved original prompt remains provenance rather than overriding a corrected description.

- Music must be instrumental and long enough for the requested interval; a shorter track is not silently accepted.
- Effects must match the requested description and duration range; shared boilerplate such as “cinematic transition sound effect” is not enough.
- Candidate ownership and R2 existence are checked before reuse.
- Catalogue lookup errors do not trigger another paid music generation as though the library were empty.
- Existing suitable R2 music/effects can be reused even when no ElevenLabs key is configured.
- New music/effect receipts carry their brief and original prompt in the R2 recovery journal, so a failed catalogue write can be retried without buying the audio again.

Matching is intentionally conservative lexical matching, not an embedding-based recommendation model. Unrelated audio should lead to a new generation rather than an arbitrary reuse. Exact stylistic interpretation still depends on the descriptions saved with the recording.

## Validation

The tests now exercise actual application functions rather than only checking example strings and arrays:

- PostgreSQL-compatible primary-key conflict handling alongside the original partial index.
- Staged response IDs surviving finalization.
- Database failure followed by R2 journal recovery.
- Repeated receipt writes preserving deletion status.
- Empty, missing, foreign-owner and same-size corrupted R2 assets preventing provider deletion.
- Direct DELETE requests, success, 404, permission failures and provider errors.
- Pending receipts and missing history IDs not authorizing cleanup.
- Brief-based matching, duration bounds, missing assets, owner isolation and unrelated SFX rejection.
- Background-audio reuse making no generation or upload request, including without a provider key.
- Recovery restoring the brief/original prompt after a database outage.
- Existing narration-upload and disabled-form behavior.

Run from `frontend/`:

```bash
node --test tests/eleven-receipts.test.mjs tests/audio-catalogue.test.mjs tests/narration-upload.test.mjs tests/motion-form-lock.test.mjs tests/sound-eviction.test.mjs
npm run build
```

Desktop/mobile regression checks:

```bash
PLAYWRIGHT_BROWSERS_PATH=/tmp/pw-browsers \
PLAYWRIGHT_BASE_URL=http://localhost:3005 \
npx playwright test e2e/narration-upload.spec.ts --reporter=line
```

The browser path is workspace-specific. Provider deletion is mocked in tests; no live ElevenLabs history was deleted and no paid audio was generated to validate these fixes.

## Deployment and operational limits

- Deploy the web application and ensure the existing maintenance cron continues running. Its call to `processProviderCleanup()` handles receipt recovery and supported provider-history deletion.
- Keep the existing ElevenLabs and private R2 credentials configured. Never log their values or commit secrets.
- Inspect `provider_delete_error` and `provider_delete_attempts` when a source remains undeleted. Do not bypass verification by setting success flags manually.
- Old recordings without provider history IDs remain preserved. Backfilling requires trustworthy provider metadata, not matching by name or guessing IDs.
- R2 journals are retained as audit/recovery records. Provider deletion deliberately keeps the R2 playback assets and reusable catalogue entries.
- This fixes provider archival/deletion and automatic background-audio reuse. It does not replace the separate old-unused-R2 eviction mechanism with a new transactional deletion outbox. That larger retention change remains separately scoped in the original handoff; its failure/retry limitations should not be confused with this provider-deletion outbox.

## Additional requested studio change

The motion project view now has a top toolbar: Projects on the left and Project settings on the right. The settings button opens the existing studio settings dialog through its existing `setDialog("settings")` handler. It is disabled during initial loading and active work, preserving the rule that project inputs cannot change during video creation. Desktop/mobile checks verify its position and callback wiring.

## Continuous landing-page showcase

Auto-slide now advances at a steady 40 pixels per second using animation frames, rather than jumping one card every six seconds. Once the first card is entirely offscreen, React moves that same keyed card to the end and corrects the scroll offset before painting. There are still only five video elements—no duplicate players or hidden playable clones.

Playback, hover, focused carousel controls, pointer interactions, page visibility, the pause button and reduced-motion preferences stop automatic movement. Manual arrows/dots still select a project, and playing one video pauses the others. Desktop/mobile tests check steady movement, a full loop without a visible jump or duplicated videos, manual navigation, playback exclusivity and reduced motion.

## Reference images: hidden filenames and required briefs

Reference cards use numbered labels rather than filenames. Every uploaded or linked reference needs a nonblank image brief before scene planning, voice-over preparation, revisions or rendering can proceed. The studio explains the missing briefs while keeping image-edit actions available. The prepare and render APIs enforce this before paid work, so a disabled button cannot be bypassed by an API request.

Linked library images can also receive briefs inside the project. These are stored as project-scoped R2 overrides (`motion-references/briefs.json`), leaving the shared library's original description unchanged. Updating, uploading or removing reference images marks the current scene plan as needing an update within the open studio session.

## Portrait full-view height correction

The mobile watch area could grow with the available screen space, while the video itself stayed fixed at `38dvh`. This produced unused black space above and below a small portrait image. The expanded video now fills 100% of its watch area, and the mobile inset is removed. `object-fit: contain` remains, so portrait videos grow taller without cropping. Portrait regression checks cover both viewing and active editing, alongside playback and draft-state preservation.
