# Weavemotion narration and audio cleanup — AI agent handoff

Last updated: 2026-12-26. Read this before changing audio storage or deleting files.

**Implementation update:** The later implementation and corrective changes are documented in [docs/AUDIO_LIFECYCLE_FIXES.md](docs/AUDIO_LIFECYCLE_FIXES.md). Read that first for current behavior. The sections below retain the original planning and audit context. Management is automatic; the user clarified that no manual studio catalogue panel is wanted.

## User's current goal

Link sounds/narrations produced by ElevenLabs to their stored R2 copies so the platform can automatically clear old, unused audio safely. Keep uploaded recordings and all audio still used by projects, clips, edits, or active jobs.

The user also explicitly wants new generated audio safely stored in R2, then the matching generated item removed from the ElevenLabs account where the provider supports deletion. Background music and sound effects must have saved prompt briefs so existing R2 audio can be found and reused instead of regenerated.

The user initially requested this handoff before implementation. Receipt/linking work has since been implemented and corrected; see the implementation update above for completed work and remaining limitations.

## Repository and workflow

- Repository: `DDstar1/motion-graphics-studio`; Next.js app: `frontend/`.
- Last pushed application commit: `605daad` (`Polish narration upload UI and guide users when voice credits are unavailable`).
- Local branch has been `work`; approved updates have been pushed with `git push origin HEAD:master`.
- User prefers direct implementation, checks, then push. Do not use Superdesign.
- Read `frontend/AGENTS.md` and the relevant installed Next.js documentation before editing application code.
- Keep the existing ivory/orange studio design, with blue used for subtle borders and accents.
- Never print credentials or commit environment files. Discover configured key names, not their values.

## What is already complete

### Narration uploads

Users can choose **Timing & voice-over → With voice-over → Upload my narration**.

- Private, authenticated uploads, split into 3 MiB chunks to avoid server request-size limits.
- Maximum file size: 25 MiB. Maximum narration duration: five minutes.
- Audio is decoded and normalized to M4A. Supported formats include OGG, MP3, WAV, M4A and FLAC.
- The original recording, after normalization, becomes the video's voice-over. Do not regenerate its voice using TTS.
- ElevenLabs `scribe_v2` transcribes the recording and provides word timestamps for scene planning.
- Recording preview, replace/remove controls, transcript display, and reopening a prepared project are implemented.
- Completed project transcriptions are cached, so updating scenes does not need another transcription purchase.
- Form inputs, including the project brief, are disabled during active video creation.

### Credit handling

When generation is unavailable, the studio offers **Upload my recording**. If transcription itself is unavailable, show that the recording is saved and suggest retrying later or continuing without voice-over. Do not imply uploads bypass all provider billing.

The prepare API exposes distinct codes:

- `NARRATION_GENERATION_UNAVAILABLE`
- `NARRATION_TRANSCRIPTION_UNAVAILABLE`

A live Scribe test accepted a 30-second audio sample and charged **8 credits** on the connected account. That was an observed account-specific charge, not a universal pricing guarantee. Transcription consumes credits too. Avoid unnecessary paid provider tests.

### Manual cleanup — already performed, do not repeat blindly

The upload error was the app's library limit, not R2 capacity or ElevenLabs credits:

- Before cleanup: 100 ready audio records; 95 generated narrations; no unfinished uploads.
- Reviewed references from motion projects, clips, video edits, and dialogue jobs.
- Found 11 unused generated recordings dated December 9, approximately 17 days old.
- Deleted those **11 database records and 13 associated R2 objects**.
- Immediately afterward: **89 audio records, 11 free slots**.
- Uploaded recordings and referenced audio were preserved. Recheck current state before any new cleanup.

Local audit artifacts, available only if this same workspace is retained:

- `/workspace/scratch/audio-cleanup-review.json`
- `/workspace/scratch/audio-cleanup-deleted-records.json`
- `/workspace/scratch/inspect-audio-cleanup.mjs`
- `/workspace/scratch/delete-old-unused-audio.mjs`

These are not committed. The deletion script was a one-off operation: do not rerun it as a recurring task.

## Why R2 storage did not prevent the error

R2 holds the actual files. `comfyTR_background_sounds` holds ownership, status and paths. The reservation RPC enforces an application limit of 100 records per owner and five unfinished operations. Uploading bytes to R2 does not remove those database records or release library slots.

Current normalized-audio roots:

- `r2:audio/background-sounds/<owner>/<sound-id>/`
- Upload staging: `r2:audio/background-uploads/<owner>/<sound-id>/`

The sound record already links to the R2 output through `storage_path`. What is missing is a consistent, explicit ElevenLabs provider receipt and a complete, retryable cleanup lifecycle.

## Important files

| Area | File |
| --- | --- |
| Studio controls and upload client | `frontend/src/components/motion-graphics-project.tsx` |
| Upload card styling | `frontend/src/app/editorial-theme.css` |
| Reserve/chunks/complete/failed-upload removal | `frontend/src/app/api/motion-graphics/narration-upload/route.ts` |
| TTS vs uploaded narration preparation | `frontend/src/app/api/motion-graphics/prepare/route.ts` |
| Restoring recording and signed playback | `frontend/src/app/api/motion-graphics/state/route.ts` |
| Audio, transcription and manifests | `frontend/src/lib/server/narration-audio.ts` |
| Provider HTTP calls | `frontend/src/lib/server/elevenlabs.ts` |
| Paid-operation identities | `frontend/src/lib/server/elevenlabs-id.ts` |
| Credit reservations and uncertain outcomes | `frontend/src/lib/server/elevenlabs-budget.ts` |
| Dialogue generation | `frontend/src/lib/server/dialogue-jobs.ts` |
| Library records and abandoned uploads | `frontend/src/lib/server/background-sounds.ts` |
| Existing eviction wrapper | `frontend/src/lib/server/sound-eviction.ts` |
| Known object enumeration | `frontend/src/lib/server/sound-paths.ts` |
| R2 operations | `frontend/src/lib/server/video-storage.ts` |
| Existing library schema and reservation RPC | `supabase/migrations/20261024151835_comfytr_background_sound_library.sql` |
| Existing generated-audio eviction RPC | `supabase/migrations/20261214130000_evict_old_generated_sounds.sql` |

## Remaining work — recommended implementation

### 1. Record an explicit provider-to-R2 link

For new ElevenLabs audio, persist a receipt associated with the owner and stable sound ID:

- Provider and operation kind: TTS, dialogue conversion, transcription, etc.
- Existing application operation/idempotency ID.
- ElevenLabs request ID and history-item ID **when actually supplied**. Inspect the real API response headers; do not invent IDs or assume every endpoint returns a history entry.
- Model ID, voice ID where applicable, creation time, and source project/clip/job ID.
- Stable private R2 paths for original source audio, normalized output, timing and manifests.
- Checksums if useful; raw and normalized audio are different bytes and need separate checksums.

Use a database mapping and/or a private per-sound R2 receipt. Do not store expiring signed URLs as canonical paths. Do not overwrite or fabricate historic provider IDs when backfilling older records. Existing storage paths can still be backfilled as known R2 links.

Preserve the existing paid-operation reservation logic. A missing receipt after a timeout must not cause the same TTS request to be purchased again automatically.

### 2. Make cleanup safe and retryable

- Decide and document a retention policy. The manual cleanup selected unused recordings older than seven days; this is not yet an automatic policy.
- Remove only old, ready, generated audio that is no longer referenced.
- Preserve uploaded recordings, music, active jobs and uncertain paid operations.
- Include motion-project narration references, clip narration audio, video-edit sound placements, and dialogue-job references.
- `comfyTR_dialogue_jobs` has **no `owner_id` column**. Scope through owned clips (`clip_id`) rather than filtering a nonexistent owner column.
- Review concurrent reference attachment and deletion; use database transactions/row locks where necessary.
- Do not rely only on foreign-key failures. Some references are JSON sound IDs.
- Keep a durable cleanup queue/tombstone containing exact paths before removing the library record, so R2 deletion failures can be retried after the record is gone.
- Delete only exact owned objects or validated per-owner/per-sound prefixes, never a broad bucket or another owner's directory.
- Repeated cleanup must be idempotent and missing R2 objects should be harmless.
- Provider-account cleanup is now explicitly requested, but is a separate stage from deleting old unused R2 assets. Follow the verified-copy rules below; do not delete provider originals before the R2 copy is complete.

### Provider-account cleanup after a verified R2 copy — newly requested

This is authorized as future functionality, not already implemented:

1. Receive the generated audio and capture its exact provider request/history identifiers.
2. Save original audio when needed, normalized playback audio, timing/manifests and the provider receipt to private R2 storage.
3. Verify the stored assets exist and are readable, with expected byte counts/checksums and valid timing. Persist the library/project links before source removal.
4. Only then enqueue removal of the **matching generated item** from ElevenLabs, using the documented deletion endpoint where supported. Keep the R2 copy and its reusable library record.
5. Persist deletion status, attempt count and retryable errors. A failed provider deletion must not trigger another paid generation. Treat an already-deleted provider item as success only for a known, correctly scoped identifier.

Do not delete voice profiles, models, unrelated history, other users' assets, or account settings. Some products may not return deletable history IDs: inspect the supported API, record that limitation and retain the source rather than guessing. This request concerns ElevenLabs-generated assets; do not apply it to unrelated providers without identifying the intended scope.

**Two independent lifecycles:** removing a verified provider source does not mean removing its R2 copy. Reusable background tracks/effects should remain in R2 until explicitly removed or covered by an agreed retention policy. The earlier cleanup of old unused generated narration is a different operation.

### Reusable background music and sound-effect briefs — newly requested

Create a searchable, reusable catalogue linked to the actual R2 asset. Store:

- A clear name and short human-readable brief describing what the audio sounds like and where it fits.
- The original generation prompt, when available, separately from the brief.
- Type (background music or sound effect), mood, genre/style, instrumentation or effect category, approximate tempo when known, duration, intensity, vocals/no vocals and loop suitability.
- Owner/access scope, stable sound ID, private R2 path, provider receipt, generation parameters and model/version where known.

Examples of briefs (descriptions, not new audio-generation requests):

- “Warm, light instrumental bed with soft piano and gentle percussion; suitable for a calm brand story.”
- “Short airy whoosh for a title transition; no voice.”

Before spending credits on new background audio, look for suitable authorised existing catalogue assets. Prefer reusing an appropriate recording, adapting its placement, volume, fades or loop where supported. Generate a new asset when no suitable match exists or the user explicitly requests something new. Do not charge for generation when merely reusing an existing R2 asset.

Expose preview/select controls and editable briefs so the user can recognise and reuse tracks. Preserve originals; save any trimmed/looped derivatives with their own links. Reuse must respect audio ownership and licensing. Do not recreate recognisable protected music from reference titles or descriptions.

For older assets, recover real prompts from stored job metadata when available. Never fabricate an “original prompt.” Label inferred descriptions as summaries and permit user correction. Do not automatically evict reusable background music/effects while cleaning narration.

### 3. Fix the upload/eviction gap

`makeRoomForGeneratedSounds` is used by TTS and dialogue generation, but the new narration upload reservation does not call it. Review safely making room for uploads too, or separating project narration capacity from the general sound library quota.

The existing SQL eviction function excludes clip/edit/recent-dialogue references but does **not explicitly exclude motion-project narration IDs**. Motion narration has a foreign key to the sound table, which can cause the eviction transaction to fail instead of selecting another unused sound. Correct this in a reviewed migration before relying on eviction for all projects.

Existing cleanup also has incomplete object enumeration:

- `soundObjectPaths` knows common audio/source/alignment/manifest filenames.
- Uploaded narration now has project-scoped `narration-<project-id>.json` transcription manifests.
- Future provider receipts must be included too.
- A scoped inventory or validated per-sound listing may be needed so these objects are not orphaned.
- `deleteSoundObjects` currently catches preview-listing failure and continues, and failed R2 deletion has no durable retry queue. Improve that lifecycle.

If changing database functions/schema, include migrations and verify they are applied to the connected deployment. A code push alone does not prove a database migration ran. No direct database password or Supabase management token was available in the inspected environment; do not claim migration application without evidence.

### 4. Improve error clarity

Distinguish a full library from too many unfinished uploads. The current combined error confused the user. Show actionable guidance and avoid blaming ElevenLabs credits for a local reservation rejection.

## Checks and acceptance criteria

Existing focused checks:

```bash
cd frontend
node --test tests/narration-upload.test.mjs tests/motion-form-lock.test.mjs
node --test tests/sound-eviction.test.mjs
npm run build
```

The latest application change passed 22 focused tests, six desktop/mobile upload/fallback checks, and the production build. Older unrelated narration tests have missing route files or stale dependency mocks; do not describe the entire legacy suite as passing.

Browser checks can run against mocked local fixtures without signing in, rendering a video, or spending provider credits:

```bash
PLAYWRIGHT_BROWSERS_PATH=/tmp/pw-browsers \
PLAYWRIGHT_BASE_URL=http://localhost:3005 \
npx playwright test e2e/narration-upload.spec.ts --reporter=line
```

That browser path belongs to this workspace; install/configure Chromium if absent in a fresh environment.

Add meaningful coverage for provider receipt creation, no provider deletion before R2 verification, source-deletion retries, catalogue ownership, brief/prompt persistence and reuse without paid regeneration, retries without duplicate paid calls, reference protection (including motion projects), concurrent attachment/deletion, owner isolation, R2 failure/retry, manifests/receipts/previews, and an upload when the library is full of safely removable old generated audio.

Success means old unused generated narration can be cleared without breaking saved work, verified provider copies can be removed from ElevenLabs while their R2 assets remain available, and background music/effects can be found by saved briefs and reused without another generation purchase. Users can upload narration without manually cleaning an otherwise reclaimable library.

## Environment notes

- Secrets are injected; do not assume a `.env` file exists.
- Supabase service key name observed: `SUPABASE_SERVICE_KEY` (not necessarily `SUPABASE_SERVICE_ROLE_KEY`).
- Storage uses `CLOUDFLARE_*` settings, with optional `VIDEO_R2_*` overrides. See the actual storage module for names.
- ElevenLabs uses `ELEVENLABS_API_KEY`.
- In this cloud shell, Node network requests required `NODE_USE_ENV_PROXY=1` to honor the configured proxy.
- Do not disable TLS verification or print secret values while diagnosing access.
