# Kimi Remotion evaluation (opt-in; Astra unchanged)

This is a compatibility and sample-quality test, not a production provider migration or a general benchmark establishing that Kimi is as good as Astra.

## Model and route

The requested coding model is `moonshotai/kimi-k2.7-code`, through fal's current `openrouter/router/vision` route. It is listed with text and image input support. The application still defaults to `gpt-6.2-astra` for source generation.

Separately, a minimal `moonshotai/kimi-k3.1-pro` request through fal's `openrouter/router` succeeded and returned `AVAILABLE`. It reported 92 prompt tokens, 44 completion tokens, and $0.00045792 cost. This confirms live availability, not Remotion code quality or a general per-token fal tariff. That model has not been substituted into the 2.7 evaluation.

## Fixture and method

- Fifteen-second, 1080 × 1920, 30 fps Weavemotion promotion with three explicitly timed scenes.
- Actual Weavemotion logo and an authorized AuraSound showcase image as two image references.
- Existing owned ACE-Step background music; no new music, narration or image generation.
- The test harness extracts the current `generateRemotionFiles` function from `motion-graphics.ts` and passes its actual system prompt, selected skill guidance and rendering contract to Kimi. It adds a strict JSON schema instruction because fal's router does not expose the same native response-format interface as the OpenAI Responses API.
- Output passes the same file schema/production normalization, plus independent entrypoint, import and unsafe-API checks. No generated source is manually repaired for a claimed first-pass result.
- Dependencies match the worker: Remotion 4.0.550, React 19.2.0 and TypeScript 5.9.3. The local Docker container has networking disabled, no API credentials, read-only source/dependencies, a non-root user, and requested CPU/memory/process limits.
- A trusted one-second control composition type-checked and rendered successfully in this environment.

The Docker image used the worker's sandbox Dockerfile with its npm-install step omitted after that step stalled. The same pinned packages were installed through the host package manager and mounted read-only into the container. This is a local test setup adjustment, not a change to the production worker.

## Recorded attempts

| Attempt | Configuration | Observed result |
| --- | --- | --- |
| Initial | Reasoning enabled, 14,000 max output tokens | 159.14 seconds; 4,532 prompt / 14,000 completion tokens; $0.05185516 reported by fal. Empty final output, so there was no source to compile. |
| Direct-output probe | Reasoning disabled, 10,000 max tokens | HTTP 422: “Reasoning is mandatory for this endpoint and cannot be disabled.” No code result. |
| Extended-budget attempt | Reasoning enabled, 26,000 max output tokens | 264.35 seconds; 4,532 prompt / 25,489 completion tokens; $0.08989322 reported by fal. Produced 15 source files (18,410 bytes). |

Reaching the output budget with empty final output indicates a generation/budget/integration failure, not evidence about the visual quality of code that was never returned. The route does not expose enough detail to claim a comprehensive diagnosis of the model internals.

## Reproduction

Use an isolated directory outside Git. Prepare `project/public/assets/ref-brand.webp`, `scene-1.webp`, and `background-music.mp3` from authorized project material. Then, from `frontend/`:

```bash
NODE_USE_ENV_PROXY=1 node scripts/test-kimi-remotion.mjs --dir /absolute/evaluation-directory --extended-budget
```

This makes a paid fal request. It stores a local submission marker and accepted request ID before polling; repeating the same attempt resumes the request or reads its saved result. An unconfirmed submission is not silently purchased again. Changed prompt/assets require a fresh evaluation directory. Do not publish job files, signed URLs, API keys or private reference images.

`--no-reasoning` is retained only to reproduce the rejected configuration, not as a recommended setting. Do not run generated source directly in the host environment. Render it only in an appropriately isolated container with the worker's pinned dependencies.

## Limits

One small creative brief cannot establish broad coding reliability, editing quality, long-video handling, caption alignment or visual parity with Astra. No fresh side-by-side Astra generation was made for this exact brief. Token prices alone do not capture reasoning overhead, failed attempts or repair costs. Actual fal usage for this evaluation is reported above instead of assuming OpenRouter list prices equal fal's bill.

## Final result

The extended-budget source passed TypeScript checking and rendered successfully with the pinned Remotion runtime, without manual source repairs. The application's existing source normalization still ran, just as it does for Astra output.

The resulting MP4 is 15.019 seconds, 1080 × 1920 at 30 fps, with H.264 video and an AAC music track. Full decoding succeeded. Representative frames at 0.8, 2.5, 4.8, 7.0, 10.8 and 13.5 seconds were reviewed.

Observed visual quality:

- Correct three-scene progression, brand palette, supplied logo/image, legible headlines and final domain.
- The intro and CTA contain substantial whitespace and fairly simple typography reveals. This is a valid composition, not evidence of premium art direction matching Astra.
- The product scene is very dark, and its overlay text competes with typography already present in the supplied image.
- The domain appears after its entrance animation rather than immediately at the start of the final scene.
- The supplied music follows the current production prompt's low `volume={0.12}` instruction. No post-render audio boost or manual visual corrections were applied.

Known reported Kimi 2.7 generation cost: **$0.14174838** across the two billed responses, including the empty first result. The rejected no-reasoning request did not return usage. The successful response alone cost about 9 cents and took about 4 minutes 24 seconds before compilation/rendering. These are observed task costs, not a claim that all future videos have this price or latency.

**Decision: leave Astra as the production default.** This test demonstrates that Kimi 2.7 can produce valid, renderable code through fal, but does not establish equal design quality, latency or broad reliability. The existing 18,000-token source-generation setting cannot simply be copied to this route without considering the reasoning budget; 14,000 was insufficient on this fixture. A production adapter also needs durable paid-job recovery, incomplete-output detection, timing/billing instrumentation and representative edit/narration tests.

Artifacts in the evaluation workspace:

- `results/kimi-2.7-evaluation.mp4` — untouched rendered test video.
- `results/contact-sheet.jpg` — frame review.
- `results/media-validation.json` — measured media properties.
- `attempt-*-stats.json` — reported token usage, cost and elapsed generation time.
- `generated-files.json` and `project/src/` — returned source after existing production normalization.

The live Kimi 3.1 Pro availability check is separate. No 3.1 Remotion generation or production model switch was performed.
