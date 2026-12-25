# ClipWeave
Last updated: 2026-12-25

## Automatic motion repair handoff

The background repair loop is unfinished. Start with
[the implementation handoff](docs/rendering/MOTION_REPAIR_HANDOFF.md) for
the incident, draft files, existing behavior and remaining tests.


## INT8 VAE incident handoff

See [the deployment handoff](docs/rendering/INT8_VAE_HANDOFF.md) for the
verified R2 model, current image build, validation failure and exact next steps.


## Public voice tests

Open [the comparison gallery](/tests) on the running frontend. It has eight
four-clip versions of *The blue ribbon*. Select a scene, then change tests to
compare the same line. Play the shared reference voice to check Zainab's
delivery. Until a result is available, the image is labeled as a reference.
See [the test matrix and offline checks](frontend/README.md#public-voice-tests).

AI-powered book-to-video studio. Turn stories into generated video clips with
reference images, narration, background sounds and frame-accurate editing.

Production: **https://www.clipweave.xyz**

## Automatic project format routing — 2026-12-18

New Story drafts are classified from their brief when the creator first asks for
a plan. Designed graphics, kinetic typography and infographic briefs are stored
as `motion_graphics`; cinematic scenes, broad video ideas and voice-over-led
video remain on the existing generation path. If the desired visual format is
unclear, the creator gets one short clarification question. Motion Graphics
projects are kept out of Story clip planning, full-story runs and ComfyUI render
submission. Apply migration
`20261218145900_motion_graphics_project_kind.sql` before deploying this routing.
Motion Graphics projects use a separate flow: confirmed ElevenLabs narration,
word timestamps, an OpenAI creative plan with reference suggestions, generated
Remotion source, private VPS rendering, automatic source repair, and saved
versions. When the project opens, OpenAI extracts spoken words from anywhere in
the brief and fills the editable narration field; if no speech is found, the
field stays empty. Apply `20261218153000_motion_graphics_pipeline.sql` as well. Build and
deploy the independent worker from [`motion_graphics_worker/`](motion_graphics_worker/)
when its VPS is ready; configure `MOTION_WORKER_URL` and
`MOTION_WORKER_API_KEY` in the app server. The worker writes completed MP4s
directly to private R2 using app-signed upload URLs. See
[`docs/motion-graphics/README.md`](docs/motion-graphics/README.md) for setup and
resource requirements.

## Reference images added after planning — 2026-12-18

Newly generated or linked images cannot leave older text-only prompts looking
ready to render. Resolving a generated suggestion atomically marks affected
clips and their continued take for prompt updates, retaining saved videos and
the existing compiled Picture ordering. Once images finish, one durable Director
batch updates prompts sequentially; interruption is recoverable through the
existing batch lease/cron. Manually linked images use the same readiness checks.
References are assigned during recompilation, not silently inserted into an
already compiled prompt. Exact speech and captions stay unchanged by rebinding.

Apply `20261218080004_resolved_references_require_prompt_update.sql` before the
website rollout. Render admission checks saved edits and reference assignments
against current owned project images before any job reservation or GPU rental,
including requests from older browser tabs. Reference resolution and prompt
recompilation do not start video generation. Existing videos still require an
explicit regeneration to adopt the corrected appearances.

## Admin GPU funding and paused-story UI — 2026-12-18

Account-isolated GPU rentals now preserve the platform admin's generation
billing exemption. Migration `20261218073819_admin_gpu_wallet_exemption.sql`
checks the verified, non-anonymous Auth account inside existing private rental
accounting; no client-supplied admin flag is trusted. Admin rentals reserve and
charge zero wallet credit, refund a pre-existing real hold once, and still use
the normal rate limits, isolation and ten-minute idle termination. Provider GPU
costs remain payable by the platform. Customer funding and settlement are unchanged.

Paused full stories show one contained status panel with the reason above its
actions, a loading state and inline retry errors. Admins see Resume generation
without Add funds; customers with a credit shortfall see both actions. The
redundant Generate full story button is hidden until the pause is resolved.
Resuming refreshes the saved run immediately. Applying the migration does not
automatically restart an admin's paused story or rent a GPU.

## New-user starter credit — 2026-12-18

New verified, non-anonymous accounts created from 2026-12-17 receive one
**₦3,000 starter grant**, converted to spendable USD cents using the same live
NGN/USD rate service as top-ups (rounded down to a whole cent). The grant is
prepared on first authenticated wallet access and independently before account
GPU funding or a rental quote, so generation cannot depend on a header poll.
Existing balances and reservations are preserved. A unique per-account grant
record and ledger entry prevent repeat grants, including after the rate changes.
If the rate cannot be verified, eligibility remains unused and the request can
be retried; no exchange rate is guessed.

Migration `20261218015627_starter_credit_for_new_users.sql` was applied to
production. The six verified December 17 signups who missed the rollout were
credited once at ₦1,530/USD: **196 USD cents each**. Humphrey's wallet now has
$1.96 available, enough for the previously rejected $0.54 reservation. Older
accounts were excluded; cancelled renders were not restarted. Five focused
tests cover eligibility, duplicate grants, atomic rollback, existing balances,
server-only access and using starter credit with the actual GPU reservation RPC.

**Next engineering task** · [Test faster worker downloads first](#first-test-faster-worker-downloads). The [12 GB persistent cache](#implementation-plan-for-12-gb-worker-caches) is on hold.

## Implementation and incident record — 2026-12-17

### Every account uses its own render GPU

Generate now automatically attaches an account-specific GPU before dispatch,
using the prepaid wallet (including starter credit). Requests from another
account cannot share that rental. Further clips across the same account's
projects reuse its GPU; simultaneous clips within that account wait for its
current clip. Insufficient credit prevents launch, and full stories pause when
they cannot fund the next clip. Standard keeps the approved **$1.00/hour** cap (raised from $0.70 on 2026-12-18)
and 35-TFLOPS floor; Fast retains its separate cap and access rules.

New renders bypass the shared turn-taking queue. Old unstarted waiters convert
to account routing on dispatch; in-flight renders finish normally. Allocation
failure never silently returns a job to the shared pool. Startup progress is
read from the rental's own labeled worker. Dedicated rentals retain their
10-minute idle deadline, with destruction performed by the cleanup sweep.

Migration `20261217162029_account_gpu_for_every_render.sql` was applied to
production before the website deployment. It adds atomic owner-scoped rental
admission, preserves wallet holds, and aligns the rental price constraint with
$1.00/hour. The RPC is service-role-only and uses invoker privileges. The shared
implementation is retained for an explicit operator rollback through
`CLIPWEAVE_SHARED_GPU_QUEUE=true`; that switch is off by default. 23 focused
database, routing, wallet and policy tests pass. No paid GPU benchmark was run.

Image suggestion cards and their copy button now show only the image-specific
prompt. The generated `Visual style`, frame-shape and no-watermark settings
header stays in the internal image-generation request instead of appearing as
part of the subject description. Existing saved suggestions are cleaned for
display without requiring a new clip plan.

### Faster speech budgeting and unified narration repair

- Before initial planning, ClipWeave computes sentence/word-boundary source
  passages within the existing 44-syllable ceiling. These are advisory timing
  hints: visual prose remains unclassified, scene headings are not spoken, and
  the Director determines narration versus character dialogue from the source.
  Existing audio-first narration beats retain their approved boundaries.
- Over-budget initial plans now split only the affected clips locally instead
  of making another model request. Exact speech, speaker slots, language tags,
  narration/dialogue tags, reference mode and H3 sections are retained. The
  60-clip ceiling and final speech validation still apply.
- Fixed the Weporta failure `The timing repair could not preserve the exact
  dialogue within the clip budget`: the budget checker counted `<n>` narration
  but the splitter previously recognized only `<d>` dialogue. Both now handle
  narration, dialogue, mixed clips and attributed tags.
- Replayed the exact failed response for project
  `43760761-4f99-4525-8687-6190046f8c9d` locally: 10 original clips became 12
  validated clips with identical combined spoken text; the repair took about
  43 ms and made no model request. This is a repair replay, not a new hosted
  generation or a change to the user's saved project.
- 39 focused tests pass. Full type-check remains blocked by the existing
  `src/app/layout.tsx` missing `LayoutProps` baseline error. Request-duration
  logs now identify initial generation versus retry time without logging story
  text. Full planning speed still requires a production measurement.
- Parallel prompt batches and progressively displaying a partial outline are
  separate follow-ups; this change targets the speech-budget and repair path.

Standard GPU searches use a **40 TFLOPS minimum** across recruitment,
availability checks and dedicated quotes. A 35 TFLOPS floor (2026-12-17) was
reverted on 2026-12-18: a live RTX 3090 rendered at about 170 s per step against
76 s on an RTX 4090, so a 13 s clip took about 25 minutes and cost more per clip
(about $0.22 at $0.53/h against $0.12 at $0.61/h). The live Standard worker group
picks up the floor at its next recruitment.

The minimum Vast reliability for render, Describe and Enhance GPUs is **0.95**
(`workerQualityFilters`, owner decision 2026-12-18). At 0.99 no datacenter GPU
passed every rule; a UK RTX 4090 at 0.98 was the cheapest one excluded. Ranking
still prefers the higher whole-percentage reliability before price. The 0.95
floor replaces the worker group's saved `reliability >= 0.99`; the first version
kept the higher saved value, so a story at 10:16 UTC found no GPU.

This section records the recent production changes, the failures they address,
and the items that still need a real hosted retry. It is intentionally written
as an operational handoff for the next engineer or AI agent.

### Story workspace and project UX

- The create flow now leads into the Story workspace. The project-type choice
  is an internal planning detail, not a permanent label shown on project cards.
- The product language is **Create Stories** rather than Create Videos.
- Project cards show the number of clips and the combined duration when those
  values exist. The wallet balance is visible in the workspace header.
- Free mode no longer presents the legacy **Rent a GPU** button. The backend
  still supports dedicated rentals for accounts or deployments that enable
  them; hiding the button is a product decision, not removal of the rental
  implementation.
- GPU preparation copy was shortened so users see a clear stage (image,
  software, or models), elapsed time, and an estimate instead of a long
  infrastructure explanation.

### Unified narration and voice changes

- A project can contain narration, dialogue, or both. The planner uses the
  unified clip voice markers (`<n>` for narration and `<d>` for dialogue) to
  determine the audio work; it no longer relies only on the old `narration`
  project kind.
- The Story tab shows the narrator setting only when the project has narration.
  Changing that setting regenerates the narration audio for existing narration
  clips and updates the saved audio references. It does **not** recreate the
  clip plan or regenerate video.
- Progress is shown beside the narrator setting while clips are updated.
- The per-clip narration endpoint now authenticates the project owner and
  performs the ElevenLabs replacement instead of returning the old 409 message
  telling users to recreate the plan.
- A migration granted the signed-in update permission needed by the bulk-save
  path. The targeted voice-mode tests pass (5/5).

### Director timing and prompt-repair recovery

The Director validates dialogue timing against the clip budget. Several real
failures exposed unsafe assumptions in the repair path:

- `The Director returned the wrong number of timing repair clips.`
- `The Director did not finish splitting the over-budget dialogue.`
- `The timing repair could not preserve the exact dialogue within the clip budget.`
- Prompt updates could also be rejected as a different scene, or invent lines
  in a silent scene.

The repair path now retries changed dialogue once, ignores ordinary silence
descriptions as speech cues, and uses a deterministic fallback when the model
returns an incomplete response, invalid schema, or the wrong number of clips.
The fallback preserves the original visual prompt and continuity metadata and
splits the exact dialogue text at deterministic boundaries. This prevents a
single malformed Director response from failing the whole plan.

The fallback is covered by code paths and pushed to `main`, but it still needs
one real hosted retry against the previously failing Weporta project before it
can be called production-proven.

### Video-to-Prompt and Video Enhance recovery

- Uploads retain the original video and the selected timeline range. The
  timeline supports a draggable start/end selection (up to 10 minutes for
  Video-to-Prompt; up to 5 minutes for Video Enhance).
- Failed worker jobs can be retried from the existing upload instead of forcing
  a new upload.
- CUDA compatibility checks and worker fallback prevent unsupported GPUs from
  silently reaching the model-loading stage.
- A previously observed failure was:
  `CUDA error: no kernel image is available for execution on the device`.
  This is treated as a worker/host compatibility failure, not a user upload
  error. The upload and selection remain available for retry.

### GPU selection and startup incidents

- Standard selection now filters datacenter hosts, CUDA compatibility, VRAM,
  system RAM, reliability, bandwidth, storage/download price, and the hourly
  cap before ranking. Eligible hosts are then ranked by health/verification and
  price, with the cheapest eligible host preferred.
- A stale machine pin and stale verified-only restriction previously forced a
  more expensive L40S (about `$0.83/hr`) even when a cheaper eligible RTX 4090
  was available. Removing those stale constraints exposed the eligible
  datacenter offer at about `$0.43/hr` during the live check.
- Worker startup can spend most of its time downloading software and models.
  The observed slow run showed roughly 40+ minutes for software setup and about
  9 minutes for model downloads. The README's faster-download experiment is
  the source of truth; do not run the real worker image or model downloads on a
  developer laptop.
- A full-story request once failed with a null `rentalId`. The rental/start
  path must either create and persist a rental before enqueueing or use the
  free-mode path without sending a null rental identifier. This remains an
  important integration-test case.

### Deployment and verification

- Changes are deployed from GitHub `main` by
  `.github/workflows/website-vps-deploy.yml`, which builds, tests, deploys to
  the VPS, and performs a health check.
- A deployment was temporarily blocked by GitHub's account billing/spending
  restriction (“recent account payments have failed or your spending limit
  needs to be increased”). After billing was restored, the run continued.
  Treat this as an infrastructure prerequisite when a workflow appears not to
  start; it is not necessarily a code failure.
- `npx tsc --noEmit` still reports the pre-existing unrelated
  `src/app/layout.tsx` `LayoutProps` error. The focused narration/voice tests
  pass; a full type-check is not currently a clean signal until that baseline
  error is addressed.

### Known follow-ups

1. Retry the affected hosted narration/Director projects after the latest
   deployment and verify saved audio, exact dialogue, and clip-plan progress.
2. Add an end-to-end test for narrator replacement without clip-plan
   regeneration.
3. Add an integration test for free and dedicated full-story starts, including
   the null-`rentalId` case.
4. Keep the persistent-volume rollout behind its feature flag until the faster
   download experiment has measured real setup time and cache-hit behavior.

## Latest fixes — 2026-12-15

- **Less GPU memory per render (GPU test pending).** One model step held several copies of the same result and ran out of memory on a 24 GB card. It now runs in slices. See the [worker README](workers/video-render/README.md#int8-memory-slicing-for-24-gb-cards--2026-12-15).
- **Story settings that cannot change are disabled.** The "Apply playback settings to all clips" button is gone, because clips follow soundtrack and subtitle changes immediately. A clip with its own choice keeps it until it is set back to "Story default". Generation speed is disabled for customers, who only have Standard. The lock note now sits under frame shape and quality, the two settings that lock.
- **Suggested images no longer block prompt updates.** ClipWeave saves its own progress label (`autoStatus`) on a suggested image, and the prompt-update input check rejected the whole project if any clip had one. The label is now removed before the check. Labels could also stick on "generating", because two images finishing together overwrote each other's save; each save now changes only its own suggestion. A label older than five minutes shows as failed, with working buttons. Migration: `20261215130000_atomic_suggested_reference_update.sql`. Apply it before deploying the website.
- **Correct prompt updates are no longer rejected as "a different scene".** The check counted shared setting words, so a right answer could look like a neighbouring clip. It now compares the words that set each clip apart. The Director is also told which clip is selected, and gets one automatic retry if it still returns another clip.
- **Turning clip numbers off works.** The column was added without update permission for signed-in customers, so every save of that project failed with "Your session has expired" and merging failed too. Migration: `20261215110000_grant_merge_clip_numbers.sql`. A test now checks that every project column the page saves has permission. One project that cannot be saved no longer stops the others from saving.
- **A new version keeps the old video until it is ready.** "Make new version" used to delete the clip's video and its later continuations, then wait for a separate Generate click. It now starts the render itself. The old video is replaced only when the new render finishes. Later continuations keep their videos and show "Needs new version". Migration: `20261215090000_keep_video_until_replaced.sql`. Deploy the website before applying it: the old page offers no Generate button on a clip that still has a video.
- **A new version uses a new seed.** The seed was fixed per clip, so an unchanged prompt would have been charged again for the same video.
- **Blocked clips say which clip is blocking them.** Updating the prompt of a finished clip returns it to draft, and later clips in that scene cannot render until it is remade.
- **Changed dialogue is retried once.** When the Director alters words quoted in a scene brief, it gets one automatic retry with the exact lines.
- **Silent scenes no longer fail a prompt update.** Sentences saying nobody speaks ("Neither Claire nor Devon speaks") were mistaken for voice cues. They now pass. If a real cue remains after the Director's one automatic retry, it becomes a gesture and invented lines are removed, instead of the update failing.

## GPU host selection — 2026-12-14

Owner decision for Standard and Enhanced render GPUs, shared queue and Dedicated GPU rentals. Settings live in code (`frontend/src/lib/vast-startup-policy.ts`), not env vars:

- **Datacenter hosts only** (`RENDER_DATACENTER_ONLY = true`). This is the first filter. Personal machines are excluded. Reason: machine 153585 had a slow network and failed hand-offs.
- **Price cap $1.00/hour** (`RENDER_GPU_HOURLY_CAP_USD`), replacing $0.50. Fast stays at $1.25.
- **System RAM at least 64 GB** (`RENDER_MIN_CPU_RAM_MB`), replacing 96 GB.
- **Storage at most $0.60/GB/month and downloads at most $0.012/GB** (`RENDER_MAX_STORAGE_USD_PER_GB_MONTH`, `RENDER_MAX_DOWNLOAD_USD_PER_GB`), replacing the worker group's $0.35 and $0.004. A fresh start downloads about 60 GB, so at most about $0.70.
- Unchanged: CUDA 12.8+, 24 GB+ VRAM, 40+ TFLOPS, 99% reliability, 500 Mbps down, 100 Mbps up.
- **Order after filtering:** a host with an unresolved fault goes last, then verified hosts before unverified and deverified ones, then **cheapest first**. Proof, retained volumes and startup timing only break price ties.
- **Host faults:** worker-recovery records (unresponsive, failed, lost heartbeat, stalled, hand-off not delivered) count as faults for 7 days, until the machine completes a render.
- **Undelivered hand-offs:** the worker is replaced rather than returned to service. Before this, the waiting clip and the recovery protected each other and the clip showed "Preparing a GPU again" indefinitely.
- On 2026-12-14, 6 datacenter GPUs passed these filters (UK RTX 4090 $0.61 verified, Czech RTX PRO 5000 / RTX 5090 $0.93–1.00, Alberta RTX 5090 $0.97).
- **Persistent volumes are off.** On 2026-12-14 the owner chose not to keep any. Both Vast volumes were deleted (80 GB model volume 65085171 on machine 122889, 12 GB software volume 65848802 on machine 10216), and Vast now lists none. `PERSISTENT_VOLUMES = { enabled: false }` in `frontend/src/lib/vast-model-volume-policy.ts` stops the app buying new ones; every worker uses temporary disk. Set it to `true` to allow volumes again. `VAST_MODEL_VOLUMES_ENABLED` / `VAST_RUNTIME_VOLUMES_ENABLED` only apply once it is on.

## Latest fixes — 2026-12-14

- **Clip numbers.** The Story setting **Clip numbers** (on by default) shows "Clip N" in the top-right corner of clip previews and merged videos.
- **Narration approval sticks.** The narration words shown in the cost dialog are saved per prompt, so the approved words are exactly the words recorded. Before, a second AI extraction could differ and the approval was refused.
- **Clearer narration states.** The narrator list says "loading…" instead of "temporarily unavailable" and retries within seconds. While the cost dialog is open, the Story panel says it is waiting for approval.
- **Full sound library.** When the 100-sound library is full, the oldest unused ElevenLabs narration and dialogue recordings are removed automatically. Uploads and music are never removed automatically.
- **Clip plans repair the Director's prompt slips.** Mismatched prompt types, text-only clips in the image layout, and pictures named but not attached are corrected instead of failing the whole plan.
- **Create voice page.** Voice Design and cloning sit side by side on desktop, with shorter copy, a "N of 10 voice slots used" count and a hint when Generate is unavailable.
- **Unified Story plan.** The design for one Story type mixing narration and dialogue is in [frontend/docs/unified-story](frontend/docs/unified-story/README.md). Not built yet.

## Latest fixes — 2026-12-13

- **Model progress counter.** The studio shows **Preparing models 3/7**: finished model files out of the worker's total.
- **Small models first.** Workers download the small model files together, then the 19 GB H3 model and 25 GB text encoder together.
- **Standard minimum stays 24 GB VRAM.** The live worker group filters `gpu_ram>=24`. The unused 30 GB script now defaults to 24.
- **Render publishing errors.** `/api/renders/complete` and `/api/renders/fail` log the real database error. They return 503 for transient failures so the worker retries the same upload, instead of a masked 400.
- **Validated clips stay validated.** A stale page save can no longer reset a rendered clip to draft.
- **Old full-story errors clear.** A failed full-story run's banner disappears once the clip it stopped on is validated.

## Free access

New accounts use starter wallet credit for their own GPU. Generate automatically
creates or reuses an account-specific rental; users do not wait behind another
account's clips. Standard uses eligible datacenter offers up to $1.00/hour.
Stories check funds before each clip. Idle rentals expire after 10 minutes and
are destroyed by cleanup. See the [frontend guide](frontend/README.md#shared-generations-and-dedicated-gpu-rentals).

## Video and dialogue recovery

Video to Prompt and Video Enhance use a [separate GPU pool](workers/unified/README.md#gpu-compatibility) with CUDA compatibility checks. When a worker fails during model loading, use **Retry** on the existing upload. ClipWeave keeps the original file and selection.

Speaker identification runs before ElevenLabs synthesis. If the primary model is retired, ClipWeave tries a second model without resubmitting a voice track.

## Automatic character dialogue

New story renders with dialogue are processed by ElevenLabs after video generation.
When the mix is ready, ClipWeave saves it for playback and export, including existing
captions and sound edits. The individual voice tracks remain editable under **Sounds**.
See the [frontend guide](frontend/README.md#elevenlabs-character-dialogue--2026-12-09)
for voice selection and fallback behavior.

## Planning and rendering

The Director plans up to 60 clips, checks each clip's dialogue budget and
splits over-budget dialogue at natural breaks. It favors a steady angle on
the speaker and listener, and suggests missing reference images for visible
main characters. The [Prompt Guide](https://www.clipweave.xyz/guide) shows
how to write the scene, dialogue and reference handles.

New story renders request an 11-second duration from MiniMax. The Director
keeps its 10- and 13-second planning budgets. Narration projects use their
own timing. Standard and Fast generation share the same clip workflow and
use different Vast worker selection policies.

## Working with prompts

Use **Copy guide for AI** on the Prompt Guide page when asking an assistant to write a project prompt. The guide asks the assistant to name the project type and paste destination, then put the finished prompt in one copyable block. [Prompt Guide](https://www.clipweave.xyz/guide)

Drag the timeline to select up to **10 minutes** for Video to Prompt or **5 minutes** for Video Enhance. [Upload instructions](frontend/README.md#video-to-prompt-uploads)

## Repository layout

| Directory | Purpose |
|---|---|
| `frontend/` | Next.js application and production website container |
| `workers/video-render/` | MiniMax H3 video worker and custom nodes |
| `node/` | Local custom-node development source |
| `workers/unified/` | Unified tool worker (describe + enhance + voice on one GPU) |
| `workers/video-describe/` | Video description worker (Whisper + Qwen3-VL) |
| `workers/video-enhance/` | Video upscaling worker (SeedVR2) |
| `workers/qwen-voice/` | Voice worker, including Vast adapter |
| `supabase/` | Database migrations, SQL tests and configuration |
| `fastapi_video_procrossing_backend/` | Standalone FFmpeg processing API and worker |
| `skills/` | Assistant writing and ElevenLabs audio skills |
| `.github/workflows/` | CI builds and cleanup schedules |
| `docs/` | Handoff records and operational guides |

## Quick start

```powershell
cd frontend
npm install
cp .env.example .env.local   # fill in Supabase, R2, Vast keys
npm run dev
```

The dev server runs at `http://localhost:3000`. `.claude/launch.json` defines
`clipweave-dev` for Claude desktop app browser preview.

## Key stack

- **Frontend:** Next.js 16, React, Framer Motion, Lucide icons
- **Auth & DB:** Supabase (Postgres, Auth, Storage, RLS)
- **Video generation:** MiniMax H3 on Vast.ai GPU workers
- **Object storage:** Cloudflare R2 (videos, exports, models)
- **Payments:** Flutterwave (NGN card checkout, live exchange rate)
- **Narration:** ElevenLabs TTS with word-level timing, MiniMax native audio
- **Voice:** Qwen voice worker (Vast), platform voice library
- **Processing:** FFmpeg (captions, trims, sound mixing, merges)
- **Analytics:** PostHog, Mixpanel
- **Deployment:** VPS at clipweave.xyz, Vercel (disabled auto-deploy)

## Features

- **Story-to-clips pipeline** &mdash; paste a story, get AI-planned clips with
  scene briefs, reference matching and continuity tracking.
- **Reference library** &mdash; upload character/location images; the Director
  matches `@mentions` in prompts to the right references.
- **Render quality tiers** &mdash; Draft (0.4 MP), Standard (0.7 MP), High (720p).
- **Background rendering** &mdash; jobs survive browser close; completion
  callbacks chain full-story runs.
- **Video editing** &mdash; trim, background sounds (up to 20 placements),
  burn-in subtitles with word-level timing, all in-browser.
- **Narration** &mdash; ElevenLabs audio-first planning with immutable audio
  reuse, or MiniMax native speech.
- **Wallet** &mdash; view existing balances. Checkout and usage billing can be re-enabled.
- **Showcase examples** &mdash; published projects auto-seed into new accounts.

## Investor demo mode

Demo mode lets an investor walk through the full studio workflow without
spending GPU time or API credits. All generation calls are faked with
`setTimeout` delays, then reveal pre-existing project data progressively.

**How it works:**

1. The showcase entry `demo-walkthrough` in
   [`examples.ts`](frontend/src/lib/server/showcase/examples.ts) copies the
   source project (`ded5d12f-...`) into the investor's account.
2. [`demo-mode.ts`](frontend/src/lib/demo-mode.ts) tracks per-project state:
   which clips and videos have been "revealed" through the fake flow.
3. `demoStripProject()` runs at load time and hides clips/videos that haven't
   been revealed yet, so the project starts empty.
4. Guards in `studio.tsx` intercept `askDirector` (plan), `generateClip`
   (render), `generateSuggestedReference` and `uploadProjectReference`,
   replacing them with timed delays that flip reveal flags and reload the
   project.

**Demo flow for the investor:**
- Open the demo project from showcase examples &rarr; sees zero clips.
- Click "Create clip plan" &rarr; 3-second fake delay &rarr; all 14 clips appear.
- Click "Generate" on any clip &rarr; ~20-second fake progress
  (preparing &rarr; queued &rarr; loading &rarr; sampling steps &rarr; saving)
  &rarr; video preview appears.
- Reference image generation fakes a 2.5-second delay; uploads are blocked
  with a toast.

**Key files:**
- [`frontend/src/lib/demo-mode.ts`](frontend/src/lib/demo-mode.ts) &mdash; all
  demo logic, state tracking and fake generation functions.
- [`frontend/src/lib/server/showcase/examples.ts`](frontend/src/lib/server/showcase/examples.ts)
  &mdash; `demo-walkthrough` showcase definition.
- [`frontend/src/lib/project-store.ts`](frontend/src/lib/project-store.ts)
  &mdash; sets `demo` flag and applies `demoStripProject` at load.
- [`frontend/src/components/studio.tsx`](frontend/src/components/studio.tsx)
  &mdash; generation guards that intercept demo projects.

## GPU workers

Video renders run on Vast.ai. A Standard worker downloads seven model files
(about 51 GB) on first boot. On 2026-12-13 a temporary-disk RTX 4090 took about
20 minutes from rental to ready, of which about 12 minutes was models. Model
volumes persist on their host machine across rentals (capped at $35/month).

- Standard: at least 24 GB VRAM (owner decision 2026-12-13), up to $0.45/hour
- Enhanced: 96+ GB RAM, up to $0.80/hour
- Worker image: `ghcr.io/ddstar1/comfyui_minimax_h3_extender`

See [`frontend/docs/VAST_OPERATIONS.md`](frontend/docs/VAST_OPERATIONS.md).

## Environment variables

The frontend reads from `frontend/.env.local`. Required server-side secrets
include Supabase service key, R2 credentials, Vast API key, Flutterwave keys,
and ElevenLabs API key. **Never commit `.env` files.**

## Tests

```powershell
cd frontend
npm test              # unit tests
npm run test:e2e      # Playwright browser tests
npm run lint          # ESLint
```

## Deployment

The VPS at `216.158.233.6` runs the production Next.js app with automatic
GitHub deployments from `main`. Vercel auto-deploy is disabled; its last
deployment is kept for rollback. Worker images build via GitHub Actions and
publish to GHCR.

---

## Changelog

See [`CHANGELOG.md`](CHANGELOG.md) for recent fixes and features.

Historical operational notes, incident records and handoff documentation are
preserved in [`docs/`](docs/) and [`frontend/docs/`](frontend/docs/).

## First test faster worker downloads

**Built behind switches, benchmark not yet run — 2026-12-13.** See the [worker implementation and test plan](workers/video-render/README.md#test-faster-cold-starts-before-persistent-storage).

- Steps 1–3 below are implemented and pass local tests:
  - per-stage and per-range `[ClipWeave timing]` records;
  - stalled-range recovery (`CLIPWEAVE_RUNTIME_RECOVERY`);
  - model prefetch overlap (`CLIPWEAVE_MODEL_PREFETCH`).
- Both switches are off by default, and the production launcher does not set them. Live workers behave as before, apart from the extra timing log lines.
- The paid Vast comparison (step 4) has not been run with the switches on.
- Baseline measured on 2026-12-13 with both switches off, before the small-first download order: image 81 s, runtime 5.0 GB in 118 s, extract 77 s, models 51 GB in 731 s (about 70 MB/s against an advertised 115 MB/s), WhisperX install about 140 s. The public `r2.dev` model URL is rate-limited for production use according to Cloudflare's documentation.
- A cold-start test of the small-first order on a host that has never run ClipWeave was started the same evening.
- Run this experiment on temporary disk before deciding whether to pay for software caches.

### Local testing restrictions

Do not download, install or run the real worker runtime, container image or model weights on the user's computer for testing. This includes local Docker, WSL and virtual machines. Use small synthetic files, mocked providers and a loopback server. Block external requests during these tests and fail if a real download is attempted. If a test needs real artifacts, skip it locally and report that limitation. Use hosted CI for image builds and obtain approval before running paid benchmarks on remote GPUs.

### Why this comes first

On the December 13 Standard run on Vast machine 153585, the image was already present. The runtime reached 93% about 1 minute 53 seconds after container startup. The next 7% took roughly 38 minutes. These are sampled observations. We need per-request timings to identify the cause.

| Stage | Observed baseline |
| --- | --- |
| Instance creation through running container | About 14 seconds |
| Software download, verification and setup | About 41 minutes 38 seconds, inferred from adjacent log events |
| Seven models downloaded concurrently | 8 minutes 49 seconds, measured by the worker |
| Instance creation through first ready check | About 54 minutes, including initialization |

### Order of work for the implementing agent

1. Instrument the current worker and reproduce the slow final ranges with a local test server.
2. Detect sustained slow requests, retry only missing bytes, compare 16 MiB ranges and up to 12 runtime requests with the current 64 MiB and six. Keep R2 primary and extend the existing pinned GHCR fallback.
3. Measure that change alone. Then overlap model prefetch with software preparation behind a separate switch. Limit combined network demand and keep a single readiness check for both.
4. Compare baseline, recovery only and recovery with overlap. Record software time, model time, wall-clock time to readiness, cost and reliability. Do not add overlapping durations together. The initial targets are 2–5 minutes for software and 11–15 minutes overall. Measure them before promising savings.
5. Report results and recommend whether to keep temporary storage alone or revisit caching. Stop here for review. Keep the current storage policy and existing volumes intact during the experiment.

## Video host storage pricing

Admin analytics shows the latest persistent volume quotes for Vast video hosts seen in the selected period. Prices include hosts above the $5 per-volume ceiling. Use the 31-day mean and median to budget for 40, 80 or 120 GB per machine. The estimates exclude compute and container charges. The $35 account storage budget still applies.

40 GB is a planning scenario. The worker currently stores the runtime and the entire model directory together on 80 GB (Standard) or 120 GB (Enhanced), plus a separate 40 GB container. A smaller persistent cache would need a separate temporary path for uncached models. A local volume can only be reused on the same machine.

## Implementation plan for 12 GB worker caches

**Deferred, 2026-12-13.** Only proceed after the [download experiment](#first-test-faster-worker-downloads) has been measured and the owner chooses to continue with caching. The preceding section describes production. The owner confirmed **$3 per volume per month and $35 total per month**. Keep the existing database ceiling. Both limits apply to storage and are independent of GPU rental prices.

**Update 2026-12-14.**
- Stall recovery is now on by default for the software download and the model downloads (see the [worker README](workers/video-render/README.md#faster-downloads-and-12-gb-software-volumes--2026-12-14)). The model prefetch overlap is still off.
- The 12 GB software volume is built behind `VAST_RUNTIME_VOLUMES_ENABLED=true` (server, default off). With the switch on, both rental paths reuse an existing full-model volume first, then a 12 GB `clipweave_runtime_m<machine>` volume, then try to buy one within $3 per volume and $35 in total, and otherwise use temporary disk. The worker falls back to temporary disk on any cache problem. Covered by mocked tests.
- `VAST_RUNTIME_VOLUMES_MAX` (default 1) caps how many software volumes may exist, counting pending purchases. The owner approved a one-machine trial on 2026-12-14.
- Still to do: step 6 (admin dashboard metrics for 12 GB quotes, hits and misses) and the trial's results (invoice rate, reattachment, cache hit, setup time).

### Target behavior

On real video generation demand, prefer a healthy, eligible Vast machine with an available, compatible local cache. Keep one **12 GB worker software volume per physical machine** when economical. The pinned runtime currently installs to about 8.69 GB. Keep all models, media, credentials, jobs and mutable user data on temporary disk. A warm instance reuses its downloaded models across clips. After 10 idle minutes, destroy the instance through the existing cleanup path and retain the software volume. Reusing it on that machine skips the software download after validation. Image preparation, model downloads and worker health checks can still take time.

### Implementation order

1. **Separate storage modes.** In `frontend/src/lib/vast-model-volume-policy.ts` and `frontend/src/lib/server/vast-model-volumes.ts`, distinguish temporary, legacy full-model and runtime-only storage. Add a server-side feature flag defaulting off. Use a separate label such as `clipweave_runtime_m<machine_id>` and an explicit cache kind in reservations. Recognize only account-owned local volumes with the right label, machine, size and attachment state. Share across Standard and Enhanced only when the runtime pins match. Never resize, relabel, erase or reinterpret existing 80/120 GB volumes.

2. **Keep enough temporary disk.** Use `vastTemporaryDiskGb(profile)` for runtime-only and uncached offers at search, ranking, quote, confirmation and launch. Today that means 120 GB Standard or 160 GB Enhanced, plus 12 GB available for a new volume. Recheck capacity after allocation. The 40 GB container shortcut belongs only to a mounted full-model cache. Mount the runtime volume at `/data` when creating the instance, verify the mount and set `CLIPWEAVE_RUNTIME_CACHE_ROOT=/data/.clipweave-runtime` before bootstrap. Use the temporary model directory setup. Never link the model directory to `/data` in this mode. Reject a missing expected mount and retry through the normal temporary path.

3. **Make installation fit.** Update `workers/video-render/slim/runtime_bootstrap.py` and verify environment propagation through `vast-start.sh`. In runtime-only mode download the archive and resume files to instance scratch. Verify the pinned SHA-256 before extraction. Check scratch space for the archive and actual free volume space for the manifest's installed size plus safety margin separately. Extract into staging on the volume, validate, write the ready marker and atomically rename on that filesystem. Preserve the preparation lock, runtime leases and safe extraction checks. On reuse verify runtime ID, checksum marker and installed files before reporting a hit. Two installed versions will not fit. If stale, corrupt, locked or too large, use temporary storage for this run and schedule safe refresh only when no lease is active. Never remove an in-use runtime. Clean interrupted staging safely and keep other worker modes working.

4. **Enforce both budgets before buying.** Update `frontend/src/lib/vast-volume-price-policy.ts`, `vast-volume-budget.ts` and `server/vast-volume-enrollment.ts`. Request a real 12 GB local quote. Use the greater of the provider's hourly total and `storage_cost × 12 / 720` when the latter is quoted per GB per 30 days. Multiply by 744 hours for a conservative 31-day budget. Compare without rounding down. Reject missing or invalid prices, amounts above $3 and projected account totals above $35. At $0.20/GB per 30 days the estimate is $2.48 per volume, so 14 fit only if no other storage consumes the budget. At $3 each, 11 fit.

   Reuse the Supabase budget lease and ledger. Reconcile existing storage, legacy volumes and pending reservations exactly once under the lease. Reserve before purchase, prevent concurrent duplicates per machine and reconcile uncertain provider responses before retrying. Keep counting outstanding charges until release is confirmed. Never buy during a price preview, analytics check or idle scan. Skip new enrollment if inventory or budget cannot be verified. Keep temporary rendering available. Never automatically delete existing volumes to make room.

5. **Wire both rental paths.** Review `frontend/src/lib/server/vast-render.ts`, `vast-managed-volume-worker.ts` and `frontend/src/lib/vast-host-ranking.ts`. Apply current GPU price, reliability, exclusion, capacity and startup rules first. Prefer compatible unbound caches among eligible hosts. Recheck ownership and availability at launch. If no suitable cache exists, try enrollment on demand or use temporary disk. Do not wait for a particular host. Preserve queue fairness, dedicated rental consent, billing, active-worker protection and idle cleanup.

6. **Measure results.** Update both `volume-observations.ts` modules, the Supabase observation schema as needed and `frontend/src/components/admin-dashboard.tsx`. Record probe size so a missing 40 GB offer cannot imply no 12 GB offer. Show 12 GB pricing, eligible host count by profile, average, median, $3 eligibility and remaining $35 budget. Keep historical quotes distinct from committed costs. Track hits, misses, last reuse and preparation time by machine. Flag rarely reused caches for review.

### Acceptance and rollout

- Run `cd frontend && node --conditions=react-server --test tests/vast-*volume*.test.mjs tests/volume-observations.test.mjs` and extend the routing and ranking tests for shared and dedicated launches. Cover exact limits and one cent over, concurrent reservations, duplicate offers, missing quotes, busy or wrong hosts, legacy volumes and temporary fallback.
- From the repository root run `python3 -m unittest discover -s workers/video-render/slim/tests -p 'test_runtime_bootstrap.py'`. Add a constrained-space test with separate scratch and cache paths. Verify first install, interrupted install, corrupt marker, changed runtime, full disk and active leases. Simulate a second instance with fresh scratch and the same cache. Assert zero software downloads on a valid hit, model downloads on fresh disk and no media or models on the persistent volume.
- Start with mocked provider calls. Ship the compatible worker before enabling the allocator. With approval for paid testing, canary one eligible machine, verify the invoice rate, idle destruction, reattachment and cache hit, then compare preparation times. Disable the flag to stop new runtime enrollments and restore the previous routing mode. Preserve existing mounts and ledger charges through rollback. Update this section and the worker and frontend READMEs with verified behavior.
