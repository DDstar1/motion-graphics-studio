# fal audio migration: completed fixes and operating notes

The initial migration is committed in `20ac2d1`. The earlier version of this file incorrectly described it as uncommitted. The follow-up fixes below are now implemented; this file is the current implementation handoff.

## Current voice-provider update

New generated narration now uses **ElevenLabs Turbo v2.5 through fal with 22 presets and packaged previews**, selected by the owner after a voice comparison. See [Turbo narration](docs/TURBO_NARRATION.md) for the current preset IDs, behavior, pricing and validation. The Kokoro-specific sections below describe the earlier migration and its historical checks; their provider choice has been superseded. Storage, transcription, audio reuse and request-recovery behavior remain applicable.

## What was implemented in the initial fal migration

- Motion Studio narration uses allowlisted `kokoro:*` voices through `fal-ai/kokoro/american-english`.
- Uploaded narration and generated narration timing use `fal-ai/whisper`, requesting actual `chunks` with word timestamps. Missing/null timing and silent recordings are rejected.
- Background music uses `fal-ai/ace-step`, with fixed instrumental/background/soft tags plus creative direction and `[instrumental]` lyrics.
- Standalone effects use `fal-ai/mmaudio-v2/text-to-audio`, not its video-dependent sibling.
- Existing suitable owned music/effects in private R2 are reused automatically before generation. No manual audio-library panel is required.

### Correctness fixes

1. Balance reads use `GET https://api.fal.ai/v1/account/billing?expand=credits` and `credits.current_balance`. An optional server-only `FAL_BILLING_KEY` takes precedence over `FAL_API_KEY`. Missing permission, malformed responses and network failures produce `null` (unknown), not zero. Unknown balance does not disable animated backgrounds. A confirmed balance below $2 does. Both state and render callers use the updated nullable contract.
2. Whisper chunks have positive word intervals, including single-word chunks. Timings are clamped to measured recording duration. `narration-timing.ts` maps recognition to the approved script using exported `timeSubtitleScript`, anchored matching and number normalization. Canonical wording is retained, punctuation stays outside word offsets for `narrationBeats`, and a materially unmatched script is rejected.
3. The narration catalogue lists only supported Kokoro voices and does not request ElevenLabs voices, clones or credit availability. Other IDs receive “Choose a new narrator voice”. Previously saved audio remains readable. Regenerating old custom/ElevenLabs voices requires selecting a supported voice; cloning is not provided by this migration.
4. The studio picker replaces an obsolete voice automatically. This alone does not invalidate an already approved plan: old narration can still render. A user's explicit voice change or script edit still requires updating the plan.
5. Preparation, rendering, the checkbox and progress display all use the same effective animation setting. A disabled/unchecked animation control cannot secretly submit `animateScenes: true`.
6. Generated WAV/FLAC data is decoded and transcoded to real stereo MP3 before renderer upload. Catalogue duration comes from the converted recording. Short music is extended intentionally to cover the requested timeline; ACE-Step requests stay within its 240-second model limit without imposing a new video-duration cap.
7. Eviction includes new narration paths and temporary `source.wav`. Generated-audio recognition accepts both historical `elevenlabs-narration-...` and current `narration-...` paths. Related narration labels are provider-neutral.

### Durable paid requests

`fal-audio.ts` now uses conditional private R2 JSON writes to claim one purchase and persist its request/result across route failures:

```
r2:audio/fal-jobs/<owner>/<operation-and-input-sha256>.json
```

A record transitions through `submitting`, `queued`, and `completed`; a confirmed upstream rejection can enter `rejected` and allow a later intentional retry. Concurrent calls cannot both claim the same operation. Submission network failures retain an unconfirmed claim instead of buying again. A known queued request resumes polling, and a completed result is reused. Rotating signed input URLs do not change the transcription identity. TTS and transcription have separate identities, so a timing failure does not repurchase speech. Music/SFX IDs are deterministic rather than random on each attempt.

A missing job record for an older processing narration is not evidence that the old request was never purchased. Such records require operator recovery; the new resume path does not blindly submit again. A crash after provider acceptance but before persisting the returned request ID remains an uncertain purchase and is deliberately blocked, rather than claiming exactly-once execution across two services.

Private JSON S3 reads can receive a weak ETag through a transport proxy. The storage helper restores a conditional-write token only when the tag matches the actual JSON body's single-part MD5 checksum; unverifiable tags are rejected. This is object-version interoperability, not cryptographic authentication. The live check caught this issue, which in-memory mocks alone had missed.

Provider errors expose sanitized messages, not the upstream body. Queue and audio download locations are validated, streaming downloads have byte limits, and fal receipts are explicitly excluded from ElevenLabs source deletion even if an erroneous history ID is present. No API key is exposed to the browser.

## Configuration and deployment

- Required: existing server-side `FAL_API_KEY`, private R2 credentials and Supabase service access. Keep `CHATGPT_KEY` and render infrastructure configured for planning/rendering; audio migration does not replace those components.
- Optional: `FAL_BILLING_KEY` with `billing:usage:read`, documented in `.env.example`. Without readable billing, the $2 animation gate cannot enforce a balance threshold; actual generation requests still enforce upstream authorization/balance.
- No new database migration is required for these follow-up fixes. Existing audio receipt/catalogue migrations remain required. They already include a provider field; journals retain `provider: "fal"` separately from ElevenLabs history semantics.
- Keep the existing cron for recovery and supported legacy ElevenLabs cleanup. No undocumented fal-history DELETE has been added.
- No automatic switch to expensive ElevenLabs generation occurs when fal fails. No GPU was rented for validation.

Rollback should preserve saved R2 assets and pending fal job journals. Prefer a reviewed code rollback for new submissions; never delete operation journals to “retry” an uncertain purchase. Before manually resolving a submitting job, establish whether fal accepted it and attach its known request ID when possible. Do not reset a claim based only on its age.

## Validation performed

- **87 focused Node tests passed**, covering provider jobs, concurrent purchase claims, ambiguous failures, sanitized 403 errors, balance permissions, streamed size limits, real WAV/FLAC-to-MP3 conversion, audio reuse, uploads, timing/number handling, form locks, eviction and legacy provider cleanup.
- Final production Next build passed. All **32 desktop/mobile browser checks passed** for narration uploads, version playback/editing, legacy-voice selection and animation payloads.
- Initial browser checks: 30 existing desktop/mobile narration-upload and version-player tests passed. Two new desktop/mobile checks passed for legacy-voice selection, approved-plan rendering and unavailable animation payloads.
- Full-suite comparison: baseline `20ac2d1` had 736 tests, 606 passing and 130 failing. The comparison run had 752 tests, 623 passing and 129 failing; comparing failing test names found **no newly introduced failure**. The existing catalogue expectation was replaced to match Kokoro. Unrelated pre-existing failures include missing routes and stale fixtures; this is not an all-suite green claim.
- Server files pass targeted ESLint. The studio component still has the same six pre-existing lint errors as its baseline (explicit `any` and synchronous effect state updates). They are not caused by this provider migration.

### Bounded live provider checks

Using the configured fal account, verified:

| Task | Result |
| --- | --- |
| Kokoro | 4.5-second normalized M4A narration |
| Whisper | 11 canonical script words aligned with positive measured intervals |
| ACE-Step | Five-second instrumental request; converted output measured approximately 4.94 seconds |
| MMAudio | 1.5-second request; converted MP3 measured approximately 1.54 seconds |
| Local mux | New narration/music/effects combined into an MP4 and decoded successfully |

The tests exercised real R2 conditional writes and cached provider results. A separate music/SFX check resumed the same operation keys, rather than buying duplicate recordings. An initial smoke request whose ID could not be persisted was retained as unconfirmed; it was not automatically retried. Test media stayed outside Git.

This verifies the audio services and local media pipeline, not a new signed-in production Motion Studio render or the deployed website. Exact fal billing entries/Whisper unit price were not verified; do not describe Whisper as free. Verify production deployment separately after push.

## Remaining product improvements, not silently implemented

- Kokoro voice preview samples are not supplied yet. The picker exposes supported voice names; no ElevenLabs sample is falsely presented as a Kokoro voice.
- This endpoint targets American English. Additional languages need separately tested model endpoints and voice lists; custom/cloned ElevenLabs voices are not interchangeable.
- Per-owner fal spending reservations/administrative reconciliation and task-level rollout flags from the broader roadmap remain future work. Existing app billing and free-render rules were not changed. Input/output limits and durable jobs bound individual operations and protect against duplicate purchases; they are not a complete account spending-cap system.
- Long-script quality, broader language coverage, perceptual music mixing and production end-to-end rendering need representative product testing. Successful media decoding alone does not prove subjective sound quality.
