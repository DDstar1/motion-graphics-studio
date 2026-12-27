# ElevenLabs Turbo v2.5 narration through fal

The owner selected Turbo v2.5 after comparing a Roger sample against Kokoro. New generated narration now uses `fal-ai/elevenlabs/tts/turbo-v2.5` through the existing server-side `FAL_API_KEY`.

This supersedes the Kokoro default in the original fal migration plan. Uploaded-narration transcription stays on Whisper, music on ACE-Step, and effects on MMAudio. No ElevenLabs subscription key or ElevenLabs credit reservation is needed for this narration path.

## Presets and UI

The shared catalogue in `frontend/src/lib/narration-presets.ts` defines the 22 allowed presets:

Roger, Aria, Sarah, Laura, Charlie, George, Callum, River, Liam, Charlotte, Alice, Matilda, Will, Jessica, Eric, Chris, Brian, Daniel, Lily, Rachel, Bill, Adam.

Roger is first and is the default for new work. Public IDs have the form `elevenlabs-turbo:Sarah`; the server validates the full ID against the allowlist and sends exactly `Sarah` as the fal `voice` parameter. Arbitrary ElevenLabs voice IDs and unlisted names are not accepted as presets.

Each preset has a packaged preview at `/voices/turbo/<lowercase-name>.mp3`. All 22 samples were generated with Turbo using the original phrase “Bring your ideas to life with Weavemotion.” They were decoded, loudness-normalized and packaged as public static MP3s. Playback requires no provider request or new charge. See `frontend/public/voices/turbo/README.md` for provenance. Public assets contain no user recordings, keys or job IDs.

The picker restores a valid saved Turbo selection. Old Kokoro/ElevenLabs narration is preserved: automatically selecting Roger in the picker does not invalidate an approved plan that uses the old saved recording. Explicitly changing the voice or script still requires updating the plan. Updating an old voice-over uses the selected Turbo preset rather than pretending the old voice is equivalent.

## Generation and recovery

`narration-audio.ts` uses this request shape:

```json
{
  "text": "<approved narration>",
  "voice": "<allowlisted preset name>",
  "speed": 1,
  "stability": 0.5,
  "similarity_boost": 0.75,
  "timestamps": false
}
```

The adapter's model allowlist includes Turbo. Kokoro remains allowlisted at the low-level adapter for existing job compatibility, but it is not offered in the new voice catalogue or used as an automatic fallback.

The returned MP3 is saved as temporary `source.mp3`, decoded/normalized to the existing M4A playback format, and transcribed with the existing Whisper adapter for scene/word timing. Turbo's own timestamp output is deliberately not adopted in this change, so timing behavior remains on the already tested path.

The stable audio ID includes the Turbo model, preset ID, approved text and generation settings, under a new versioned identity. Different voices cannot reuse each other's recordings, and a Kokoro recording cannot be misidentified as a Turbo result. Owned recordings and timing manifests remain in private R2. Existing durable fal job records retain accepted request IDs and recover completed results rather than buying again. A transcription retry reuses generated speech.

New receipt metadata records the full Turbo model ID, selected preset and `provider: "fal"`. These records cannot enter legacy ElevenLabs history deletion. Existing eviction includes `source.mp3`; no migration or mass regeneration of previous projects is required.

## Pricing and configuration

fal's observed Turbo v2.5 rate is $0.05 per 1,000 input characters, compared with Kokoro's $0.02. This is the owner's requested quality choice; it is not claimed to be the cheapest model. Timing transcription is billed separately by fal. Actual charges and current rates must be checked independently of these published-rate estimates.

Source: https://fal.ai/models/fal-ai/elevenlabs/tts/turbo-v2.5/api

No new environment variable or database migration is needed. The existing `FAL_API_KEY`, R2 access and Supabase service access remain required. Optional `FAL_BILLING_KEY` behavior for animated backgrounds is unchanged. No changes were made to app billing or free-render allowances.

## Validation

- All 22 presets successfully generated their short preview through the real fal endpoint, and every packaged MP3 decodes successfully.
- Tests check the exact 22 names, default selection, valid preview paths, rejection of obsolete/arbitrary IDs, exact selected preset passed to Turbo, and independent cache entries for every preset.
- Recovery tests verify that a failed Whisper timing step does not repurchase speech and completed narration is reused.
- Browser checks cover preview playback, selecting Sarah, submitting that selection, restoring it after reload, and rendering an approved legacy-voice plan without secretly enabling unavailable animation.
- Validation passed: production Next build, **89 focused Node tests**, **36 desktop/mobile browser checks**, and targeted ESLint for the changed server/preset modules. The browser total combines the 34-test regression run and two additional old-Kokoro migration checks.
- Successful push is not proof of a verified live deployment.
