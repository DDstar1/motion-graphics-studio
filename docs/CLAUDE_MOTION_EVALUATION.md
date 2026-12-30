# Claude through fal: isolated motion-graphics evaluation

Historical evaluation before migration: at the time of this test, production still used `gpt-5.6-luna` and `gpt-6.2-astra`. The subsequent user-authorized migration is documented in [MOTION_FAL_MIGRATION.md](MOTION_FAL_MIGRATION.md). The results below describe this particular earlier test.

## Models and fixture

- Planner: `anthropic/claude-haiku-5.5` through fal `openrouter/router/vision`, reasoning off, 9,000 maximum output tokens.
- Remotion source: `anthropic/claude-sonnet-5.6` through the same route, reasoning on, 32,000 maximum output tokens.
- 27-second portrait Weavemotion advertisement, 1080 × 1920 at 30 fps.
- Existing 22.32-second Roger ElevenLabs v4 Turbo narration, original Weavemotion mark, and authorized Gym/GlowUp/SwiftHaul/AuraSound showcase images.
- Existing original instrumental from the owner's private R2 catalogue. No new narration, music or image generation was purchased.
- A new fal Whisper request supplied real word timings for the approved narration.

The harness extracts the actual production planning and source-generation functions, schemas and selected skill guidance. It bridges the structured-output contract to fal using strict JSON instructions and local validation. The app's normal source normalization still runs.

## Observed results and charges

| Request | Input tokens | Completion tokens | Observed request time | Reported USD cost |
| --- | ---: | ---: | ---: | ---: |
| Haiku initial plan | 8,798 | 1,857 | 10.49 s | $0.0018083 |
| Haiku timing correction 1 | 10,771 | 1,938 | 10.48 s | $0.0020461 |
| Haiku timing correction 2 | 12,821 | 1,897 | 8.65 s | $0.0022306 |
| Sonnet source | 10,688 | 21,111 | 122.90 s | $0.2324860 |

Known reported LLM charges total **$0.238571** (about 23.86 cents). Planning accounts for **$0.006085** (about 0.61 cents). These figures exclude Whisper, which did not return usage cost, reused assets' original costs, and rendering compute. They are not an all-inclusive commercial per-video price.

An initial Sonnet request with reasoning off was rejected with HTTP 422: reasoning is mandatory for that endpoint. That rejection returned no usage, so no charge is asserted for it. The accepted Sonnet request returned six source files, approximately 28 KB, passing schema/static checks and TypeScript without manual code repairs.

The initial Haiku plan exceeded the narration's 56-word index range. A test-harness bug initially failed to forward correction turns; its cache reused that same response rather than buying duplicates. The corrected harness forwards the whole correction conversation, keeps a stable parser across client instances, and saves each paid correction under a separate attempt. Haiku needed two actual paid timing corrections before passing production timing validation. The times above are individual request wall times; they exclude intervening harness debugging.

## Render and visual review

Generated TSX ran in a disposable, non-root Docker container with networking off, no provider credentials, read-only source/dependencies, and requested CPU/memory/process limits. Dependencies match the worker: Remotion 4.0.550, React 19.2.0 and TypeScript 5.9.3. A trusted one-second control composition rendered first.

The source passed TypeScript and rendered successfully without manual repairs. Full MP4 decoding passed: H.264, AAC, 1080 × 1920, 30 fps, **27.008 seconds**, 10.15 MB. Representative frames at 1.5, 5, 8.5, 12.7, 15.8 and 23.5 seconds were reviewed. Measured integrated audio was **-16.95 LUFS**, true peak **-2.65 dBTP**. No post-render audio mastering was applied.

The clip has a readable kinetic hook, moving portrait cards, particles, a simple idea-to-brand transformation and a clear final website/CTA. Some supporting cards intentionally bleed outside the frame. Typography is relatively simple and this is not evidence of universal parity with Astra.

The source uses meaningful narration cue indices rather than faithfully consuming Haiku's approved scene ranges; its `scenes` prop is unused. Strict approved-plan adherence is therefore not established. Do not treat passing timing validation as proof of scene-planning quality or exact source fidelity.

## Cheaper planner finding

Checked short-context rates per million tokens: Haiku 5.5 is $0.10 input / $0.50 output, versus the previous Luna's $0.20 / $1.20. Haiku's higher input tier begins above 100,000 prompt tokens. The fal usage reported in this test matches the lower Haiku rates.

Haiku is cheaper per token on this fixture, but retries can consume those savings. No fresh Luna run on the identical fixture was purchased, so there is no measured claim that Haiku is cheaper per successful plan or equally reliable. This evaluation alone was not evidence for switching defaults; the subsequent user-authorized migration adds durable job recovery and validation. Broader source-fidelity evaluation remains useful.

The billing lookup using the environment's `FAL_API_KEY` still returned HTTP 403; no separate `FAL_BILLING_KEY` was configured. Generation and per-request reported cost worked. Remaining fal balance could not be verified.

## Reproduction and artifacts

`frontend/scripts/evaluate-claude-motion.mjs --dir /absolute/evaluation-directory` is explicitly opt-in and makes paid requests. Prepare `fixture.json`, local `project/public/assets/ref-ID.webp` images, `narration.m4a`, and `background-music.mp3`. The fixture supplies narration, its measured duration, approved duration, references and a hosted audio URL for transcription. Use `NODE_USE_ENV_PROXY=1` where required by the Cloud runtime.

The harness stores submission markers, accepted request IDs, exact inputs and public results outside Git. Repeating an unchanged phase resumes that accepted job or reuses its saved result. Changed inputs are rejected to avoid accidentally repurchasing. It excludes provider reasoning from saved router results and never executes generated TSX on the host.

Local evaluation root: `/workspace/shared/claude-sonnet-test`.

- `results/weavemotion-sonnet-5.6.mp4`: rendered video.
- `results/storyboard.jpg`: six-frame review.
- `results/media-validation.json`, `results/audio-analysis.txt`: measured validation.
- `approved-plan.json`, `generated-files.json`, `project/src/`: plan and returned source.
- `*-stats.json`: reported model usage/cost and observed request time.

Do not publish private job files, reference assets, recording URLs or credentials. No production database records, wallet claims, render workers or model defaults were modified by this evaluation.
