# Motion Studio: Claude and FLUX through fal

Motion Studio generation no longer requires `CHATGPT_KEY` or an OpenAI API balance. There is no automatic OpenAI fallback.

| Stage | Provider/model |
| --- | --- |
| Unlabelled narration extraction and script writing | fal router / `anthropic/claude-haiku-5.5` |
| Creative scene planning | fal router / `anthropic/claude-haiku-5.5` |
| Remotion source and active state-polling source repair | fal router / `anthropic/claude-sonnet-5.6` |
| Scene images | `fal-ai/flux-2/klein/4b`, four steps, native 720×1280 portrait |
| Speech, transcription, music and effects | Existing fal audio pipeline, unchanged |
| Optional animated backgrounds | Existing fal MiniMax pipeline, unchanged |
| Final rendering/storage | Existing Vast worker / private R2, unchanged |

The shared narration extractor also serves legacy narration projects. Other legacy story/director, reference-generation and editing modules still contain OpenAI calls; this is a Motion Studio migration, not a claim that the whole shared ClipWeave codebase is OpenAI-free. The separate claim/reserve repair coordinator remains an unfinished draft; see `rendering/MOTION_REPAIR_HANDOFF.md`. Its provider context now uses the claimed owner/project rather than a service label.

## Configuration and release

Set `FAL_API_KEY` on the web deployment, with access to the router and Klein endpoints. Keep existing private R2 and Supabase credentials. Sonnet requires reasoning enabled on this endpoint; it receives a 32,000-token budget. Haiku uses reasoning off and a 9,000-token planning budget. Returned router reasoning is discarded and never stored or exposed by this adapter.

**Apply `supabase/migrations/20261230000001_motion_fal_usage.sql` using the normal database migration process.** It extends the generation-usage provider constraint to `fal`. GitHub's web/image deployment does not apply database migrations. The available environment has a service REST key but no SQL migration credential; this migration has not been applied from this session. Without it, generation still works and private R2 ledgers retain provider usage, but the admin dashboard cannot persist these new cost rows. Do not classify fal costs as OpenAI to evade this constraint.

The admin provider filter and totals include fal, while render commission and GPU details remain restricted to actual Vast/RunPod renders. Reported dollar charges retain fractional cents. Klein's $0.005 image cost is an estimate at the published rounded-megapixel rate, not a provider-reported charge.

## Recovery and validation

`fal-motion.ts` conditionally claims one purchase in `motion-graphics/fal-jobs/<owner>/` in private R2. Accepted request IDs are saved before polling. Retrying the same semantic input resumes the saved request; expiring image read URLs do not change its identity. Completed outputs are reused. Unconfirmed submissions are not automatically purchased again: investigate the existing fal request before clearing a claim. A confirmed pre-acceptance rejection may be retried. A failed accepted job likewise remains saved rather than silently creating another charge.

All correction turns are preserved when using fal's single-prompt router. Output is locally validated against the existing strict Zod schemas. One bounded schema-format correction is allowed; existing planning timing corrections are retained. Partial, empty and invalid output fails without overwriting an approved plan. Planner inputs now explicitly label every word's zero-based index and final allowed index. Narration extraction still verifies exact ordered substrings; deterministic quoted narration works without an AI request.

Klein results are safety-checked, downloaded only from approved fal media hosts with a byte limit, optimized with the existing Sharp pipeline, and stored as 1080×1920 WebP in private R2. Stable per-scene IDs allow completed R2 images to be reused without depending on expiring provider URLs. Klein text-to-image uses supplied reference descriptions in the scene prompt; it does not receive reference pixels as an image-edit model. Exact brand/logo references remain bundled separately for Remotion.

Source path validation now checks the actual returned entrypoints rather than a pre-populated allowlist. Existing reference-array normalization instructions and historical render-error diagnostics are preserved.

## Checks and live evidence

- Production build and TypeScript passed; 39 focused tests, 8 ZIP/worker validation tests and 12 desktop/mobile workflow browser checks passed.
- Focused tests cover durable paid-job recovery, ambiguous submission, confirmed rejection, rotating media URLs, correction history, mandatory Sonnet reasoning, schema failure, exact narration extraction, planning options and render recovery.
- Real Klein smoke test exercised the production `generateSceneImages` function, generated a portrait image and verified the private R2 copy. No OpenAI request was made.
- The Claude evaluation harness exercises the actual planning/source functions with strict output validation; `--3d` adds an isolated Three.js test contract, without expanding production worker dependencies.
- The older `narration-server.test.mjs` suite has pre-existing missing mock dependencies (`sound-eviction.ts`, `narration-extraction-cache.ts`); it is not a passing validation claim for this migration.
- Older ZIP pipeline fixtures omit already-required scene image/video fields; the eight archive/schema/path checks pass independently.
- Existing ZIP-decoder `require()` is the sole existing lint exception in the changed source module; newly introduced provider/extraction/admin code passes targeted lint.

Run from `frontend`:

```sh
node --conditions=react-server --test tests/fal-motion.test.mjs tests/motion-klein.test.mjs tests/admin-analytics.test.mjs tests/fal-audio.test.mjs tests/fal-narration-recovery.test.mjs tests/narration-extraction-cache.test.mjs tests/motion-plan-options.test.mjs tests/motion-background-render.test.mjs
npm run build
```

The earlier 2D evaluation and its limitations are in `CLAUDE_MOTION_EVALUATION.md`. Do not publish private queue files, signed media URLs or API keys with demo artifacts.
