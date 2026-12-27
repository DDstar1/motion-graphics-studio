# ElevenLabs v4 Turbo narration through fal

New generated narration uses `elevenlabs/tts/eleven-v4-turbo` with the existing server-side `FAL_API_KEY`. This supersedes the earlier Turbo v2.5 default. The endpoint intentionally has **no `fal-ai/` prefix**. ElevenLabs subscription credits and a direct ElevenLabs API key are not used.

## Presets and previews

`frontend/src/lib/narration-presets.ts` defines all 22 supported stock presets: Roger, Aria, Sarah, Laura, Charlie, George, Callum, River, Liam, Charlotte, Alice, Matilda, Will, Jessica, Eric, Chris, Brian, Daniel, Lily, Rachel, Bill, Adam. Roger remains the default. IDs are `elevenlabs-v4-turbo:<Name>`; arbitrary custom IDs are rejected.

Every preset has a newly generated v4 Turbo preview at `/voices/v4-turbo/<lowercase-name>.mp3`. These are actual provider outputs, not renamed v2.5 previews. The original phrase is “Bring your ideas to life with Weavemotion.” Files are normalized to -16 LUFS and encoded at 96 kbps. Playback is static, with no provider calls or credit spend. The old `/voices/turbo/` files remain available for old clients.

## Request and recovery

Generation and previews use the shared settings:

```json
{
  "text": "<approved narration>",
  "voice": "<allowlisted preset name>",
  "stability": 0.65,
  "similarity_boost": 0.75,
  "language_code": "en",
  "output_format": "mp3_44100_128",
  "timestamps": false
}
```

The old `speed` parameter is omitted because the v4 Turbo schema does not expose it. The selected settings match the owner's auditioned Roger sample apart from its optional sample seed. MP3 output is saved temporarily as `source.mp3`, normalized to the existing M4A format, and transcribed with fal Whisper for word timings. Upload transcription, ACE-Step music and MMAudio effects are unchanged.

A new versioned audio identity includes the full model, v4 preset ID, project, text and settings. v2.5 output cannot be mistaken for a v4 cache hit. Private audio and timing manifests stay in R2; receipts record `provider: "fal"` and the exact model. Durable accepted fal jobs resume without buying speech again, including after timing failures. Temporary source audio is removed after the normalized file and timing manifest are saved.

The low-level fal adapter retains the old endpoint allowlist entry for compatibility, but new narration does not select it or fall back to it.

## Existing projects

The picker maps saved `elevenlabs-turbo:Sarah` to the v4 Sarah option (and likewise for every supported name). This does not classify old audio as v4 or invalidate an approved old plan merely on load. An explicit voice/script change or plan update uses the selected v4 preset. Existing recordings and completed versions remain intact; there is no mass regeneration, database migration or new environment variable.

## Pricing

The checked fal listing is $0.04 per 1,000 input characters, versus $0.05 for Turbo v2.5 and $0.10 for v3. Timing transcription is charged separately. These are published-rate estimates, not billing receipts. App wallet prices and free-render allowances are unchanged.

Source and schema: https://fal.ai/models/elevenlabs/tts/eleven-v4-turbo/api

## Validation

Focused checks cover the exact 22 presets, actual decoded preview files, strict preset validation, the exact fal route/settings, per-voice cache isolation, paid-job recovery, and legacy preset restoration. Browser checks cover preview playback, selecting/submitting/restoring Sarah, and rendering approved legacy-voice plans without triggering regeneration.

Current checks: production build, targeted ESLint, **21 focused Node tests**, and **22 desktop/mobile browser checks** passed. Browser tests used the installed Chromium with mocked app endpoints, so no production renders were purchased. All 22 public previews were generated through the real fal v4 Turbo route and decoded successfully.

An additional run including the broader historical `narration-workflow.test.mjs` passed 30 tests and failed its existing story-plan button-label expectation (`Create clip plan + narration` versus `Create clip plan`). That unrelated story-label code and test are unchanged here. The broader test requires Node's `--conditions=react-server` because it imports server-only modules.

A Git push alone does not verify deployment.
