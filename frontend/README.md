Last updated: 2026-12-26

## Motion graphics system -- current state (2026-12-26)

### Worker architecture

The motion render worker is a flattened Remotion renderer (no Docker-in-Docker).
Image: `ghcr.io/ddstar1/motion-graphics-studio-worker:latest`, built and pushed
by `.github/workflows/publish-packages.yml`. See `motion_graphics_worker/README.md`
for full worker documentation.

### Scene planning

- OpenAI structured output generates a creative plan with `durationSeconds` per scene
- Schema in `src/lib/server/motion-graphics.ts` enforces `durationSeconds: z.number().min(0.5).max(60)` on each scene
- Templates receive scene durations so they can time transitions correctly

### Animated backgrounds

- fal.ai MiniMax (`minimax/h3-max-turbo/image-to-video`) generates 480P ~5-second clips per scene
- Templates must NEVER loop animated background videos -- play once and freeze on last frame
- Scene videos are stored in `render_context->'sceneVideos'` on the versions table
- `.mp4` files are accepted by the worker with a 50MB size limit

### Render progress

- Worker parses Remotion's frame output (`--log=verbose`) with regex to report incremental progress
- Progress flows: worker SQLite -> app polls worker -> updates `comfyTR_motion_graphics_versions.progress` -> UI polls state endpoint
- Stages: 5% (started) -> 6-99% (frames) -> 100% (done)

### Auto-repair

Disabled during test phase. The state route checks `repair_attempt < 1` (effectively zero attempts).
Users see "Press 'Create another video' to try again" on failure.

### Worker cleanup

The Vast.ai serverless endpoint group (ID 50592) has a built-in `inactivity_timeout` of
600 seconds (10 min) that auto-stops idle instances. As a fallback, `destroyIdleMotionWorkers()`
runs in the Supabase cron job `weavemotion-vast-cleanup` (every 5 min) and in the state
polling endpoint when no renders are active.

### Free renders

3 free motion renders per account, tracked in `comfyTR_free_motion_claims` table.
After free renders are used: N500 per version charged from wallet.
Logic in `src/app/api/motion-graphics/render/route.ts` (constant `FREE_MOTION_RENDERS = 3`).

---

Automatic repair work is unfinished. See [the repair handoff](../docs/rendering/MOTION_REPAIR_HANDOFF.md)
for current code, drafts and continuation steps.

## Motion worker allocation

Motion worker boot now uses a durable Supabase endpoint lease, explicit port
8000 publication and cleanup of newly rented instances on startup failure.
The applied migration is 20261225060255_motion_worker_provisioning_lease.sql.
See [the worker guide](../workers/motion-render/README.md#worker-provisioning--2026-12-25)
for uncertain-rental reconciliation and offline tests. Model and GPU filters
for normal Standard video generation are unchanged.


## Motion render queue recovery

The state endpoint expires queued/rendering versions without a worker job ID
once they are ten minutes old. It uses conditional updates so a concurrently
submitted or completed job is preserved. Submitted jobs survive transient poll
errors; an hour-old job whose worker remains unreachable becomes retryable.
Worker availability failures do not trigger OpenAI source repairs. Polling a
legacy version without worker_url only discovers existing workers and never
rents a replacement. Worker reuse requires the exact endpoint label.

The 2026-12-25 incident affected revision 4, which had been queued for about
47 minutes without either worker_job_id or worker_url. Vast listed no instances.
That stale row was changed to failed with its source and plan retained. Cached
render generation can be reused by the existing retry flow. See
src/lib/motion-render-recovery.ts and tests/motion-render-recovery.test.mjs.


## Motion Graphics scene review

Scene review uses a compact scene selector and one detail panel. Desktop shows
the selector beside the selected scene; mobile uses a horizontal scene strip.
Previous/next buttons navigate without expanding the whole plan. Visual
direction starts as a two-line preview with a Read direction control. Each
scene keeps its full visual instructions and on-screen text available.
Creative skill identifiers remain in the saved plan and generation inputs.


## Motion Graphics scene review

Scene review uses a compact scene selector and one detail panel. Desktop shows
the selector beside the selected scene; mobile uses a horizontal scene strip.
Previous/next buttons navigate without expanding the whole plan. Visual
direction starts as a two-line preview with a Read direction control. Each
scene keeps its full visual instructions and on-screen text available.
Creative skill identifiers remain in the saved plan and generation inputs.


See [the INT8 VAE deployment handoff](../docs/rendering/INT8_VAE_HANDOFF.md) for the active incident,
verified mirror and pending worker rollout.

## Public voice tests

Visit `/tests` without signing in. The static comparison page does not create
user projects, charge credits, provision workers or enqueue renders. Its
four-scene story uses the public Zainab rain still and a synthetic Nigerian
English reference recorded for this test. Do not place personal voices, user
media, signed URLs or credentials in the public directory.

| Test | Target hardware | Model and precision | Steps | Attention |
|---|---|---|---:|---|
| A | RTX 4090 | MiniMax H3 INT8 | 16 | Native |
| B | RTX 4090 | MiniMax H3 INT8 | 20 | Native |
| C | RTX 4090 | MiniMax H3 INT8 | 16 | Sage |
| D | RTX 4090 | FastH3 Omni INT8 | 8 | Native |
| E | RTX 4090 | FastH3 Omni INT8 | 8 | Sage |
| F | RTX PRO 4000 | FastH3 Omni INT8 | 8 | Native |
| G | RTX PRO 4000 | FastH3 Omni NVFP4 | 8 | Native |
| H | RTX 5090 | FastH3 Omni NVFP4 | 8 | Native |

Each project has four independent 11-second requests at 1152 × 640 and 24 fps.
Each cut has a distinct fixed seed, reused across projects. Compare close-up
speech, walking, raised volume and the return to a quiet close-up. These tests
measure consistency across independent cuts. There is no previous-output
conditioning. This avoids feeding different generated inputs to later clips.
D versus A changes the entire sampling recipe. G versus F changes both the
diffusion and encoder precision.

From `frontend`, run `node --test tests/voice-benchmark.test.mjs` offline.
The server generates the fixtures with `src/lib/voice-benchmark.ts` and
`assembleH3Workflow`. Project JSON downloads contain four ComfyUI API graphs
plus hardware and launch settings. Reference paths are public URLs relative
to the site root. For an approved isolated run, stage each image and audio file
under the corresponding exported input name and run each graph in a clean
cache namespace. Apply workerArgs at process startup. Verify actual GPU,
backend, model files, available custom nodes and licensing before running.
Use the original generated audio. Record elapsed time, cold start, transfer,
peak VRAM, failures, speaker match, dialogue errors and loudness per cut.

These are experimental graphs. Production validation still restricts allowed
models and sampling. Verify Omni compatibility with the extender on a hosted
canary first. Do not rent GPUs or download weights for local checks. Wait for
explicit owner approval before any paid run.

To publish approved results, put the four browser-playable H.264/AAC files
under `public/tests/<project-id>/1.mp4` through `4.mp4`, then rebuild.
Use the ID in the JSON filename, e.g. `public/tests/omni/2.mp4`. Only include
reviewed results for the exact exported settings. Missing files remain pending.

## Motion Graphics narration autofill — 2026-12-18

When a Motion Graphics project opens, the page loads its saved narration first.
If there is none, `POST /api/motion-graphics/extract-narration` sends the brief
to the existing AI narration extractor and fills the editable narration field.
The model looks for spoken words wherever they appear in the brief; no narration
or an unclear passage leaves the field empty for the creator to edit. This step
does not generate audio. ElevenLabs generation still starts only after the
creator confirms narration credits. The form keeps the full brief in a collapsed
panel and uses a compact extraction status (`src/components/motion-graphics-project.tsx`).

The extraction endpoint requires an authenticated same-origin request and limits
briefs to 50,000 characters. It reuses `extractNarrationPrompt` and returns an
empty narration when no spoken passage is present. See
[`docs/motion-graphics/README.md`](../docs/motion-graphics/README.md).

## Real screenshots for website and app adverts — 2026-12-18

When a story is about a real website, app or product, the Director now asks the creator to
upload screenshots of the screens it needs ("Upload a real screenshot" cards, never
generated) and stages attached screenshots so Ref2VA copies them as faithfully as it can:
large, flat, straight-on, real headings quoted exactly, small print left unreadable rather
than invented. See `src/lib/server/README.md`.

## Open pages after a deploy, and older copies of a project — 2026-12-18

- **Reload after a deploy.** `VersionReloader` (in the root layout) records the
  revision from `/api/healthz` when the page loads and checks it every two minutes and
  whenever the tab becomes visible. When a newer revision is live it shows "ClipWeave
  was updated · Reload" and reloads by itself once that is safe (`src/lib/version-reload.ts`):
  never while a text field is focused or a non-GET `fetch` or XHR (an upload or save)
  is still sending; otherwise when the tab is hidden or the user has been idle for two
  minutes. Locally the revision is "unknown", so development never reloads.
- **Narrator voice saves.** `saveAccountProject` writes `default_narrator_voice`, and a
  clip's `narrator_voice` and `narration_text`, only when this page changed them
  (`narratorVoiceWrite`). A page opened before a voice was set elsewhere had saved its
  empty voice over the new one and erased every clip's ElevenLabs narration. If the page
  changed the voice and the saved voice also changed since it loaded, the save is
  refused with a reload message instead.

## Late reference binding and compilation — 2026-12-18

`reference-linking.ts` finds newly attached images mentioned in a clip's brief
and flags it and downstream clips in the same continuous take. It retains
existing videos, edits, speech, pending user changes and compiled reference-slot
order. Project saves, suggestion resolution, uploads and library attachment use
this reconciliation. A later cut remains independent. Dirty prompts remain
eligible for Update all prompts even when their old videos are still available.

`comfyTR_update_suggested_reference` now removes a resolved suggestion and marks
its prompt dirty in the same transaction. A render in progress prevents rebinding.
`scheduleAutoReferenceRevisions` waits for image suggestions to resolve, then
creates one durable Director batch instead of competing single-clip jobs. The
existing batch recovery handles interrupted workers. Failed/busy attempts retain
the dirty state so clips never become silently renderable with stale prompts.

Both workflow assembly and server admission detect newly linked references
missing from saved compiled slots. Server admission also rejects pending edits,
stale continuity and missing image uploads before creating or funding a render
job. Legacy image names prefixed with `@` resolve through canonical handles;
underscore/hyphen handles also support their ordinary spaced names. Unknown
unquoted `@mentions` require a matching image or an explicit edit/quotation.

Migration: `20261218080004_resolved_references_require_prompt_update.sql`.
Focused tests cover atomic resolution, ownership, busy renders, take boundaries,
preserved videos and literal speech, readiness, and durable batch reuse.

## Paused-story controls and admin accounting — 2026-12-18

`StoryRunPause` replaces the overlapping funding error/buttons with a responsive
status panel. Its actions wrap on narrow screens; Resume has a pending state,
prevents duplicate clicks, displays returned errors inline and refreshes the
parent's run after success. The primary full-story button is hidden while paused.
The wallet's admin display flag hides the top-up action but does not grant billing
permissions: migration `20261218073819_admin_gpu_wallet_exemption.sql` verifies the
existing platform-admin email against confirmed, non-anonymous `auth.users`.
Keep that predicate aligned with `isPlatformAdmin` if the admin identity changes.

Rental accounting remains invoker-only and inaccessible to public/browser roles;
it runs under the existing service-only rental functions. Admins have zero wallet
holds/charges, including settlement and idle phases, while genuine older holds
are refunded once. Customer accounting, GPU price caps and ten-minute termination
are unchanged. The quote endpoint also returns zero required wallet credit to an
authenticated admin. No paused story is restarted by the migration itself.

Verified with real migration tests for zero-balance admins under `service_role`,
customer shortfalls, unverified/anonymous rejection, hold refunds, zero settlement
and idle termination, plus isolated panel layout checks at 360px and 900px.

## Automatic new-user credit — 2026-12-18

Verified non-anonymous accounts created from 2026-12-17 get a one-time ₦3,000
starter grant on wallet access or before GPU funding/quoting. Wallets use USD
cents, so the server fetches the existing live top-up exchange rate and records
the conversion permanently with the grant. Repeat requests never replenish a
spent grant or change its original conversion. Older accounts are not included.
Deploy migration `20261218015627_starter_credit_for_new_users.sql` before this
website version. The six missed December 17 signups have already been repaired
in production. No render was automatically restarted.

## Video to Prompt uploads

Choose a video up to 500 MB. Drag the green section to move it or either edge to trim it. Video to Prompt accepts up to **10 minutes**. Video Enhance uses the same timeline with a **5-minute** limit.

The upload button shows the percentage and transferred file size. The full file uploads to storage. Only the selected section is transcribed and described or enhanced with its matching audio. If storage verification reports an incomplete upload, upload the source again.

## Recovering audio or video processing

**Retry** on an existing video reuses the saved upload and section. A GPU startup error leaves the video in storage. Re-upload only if storage verification reports a missing or incomplete file.

For story dialogue, a model retirement triggers an automatic fallback during speaker identification. A failed identification leaves the original audio in place. A [safe recovery](../supabase/README.md#character-dialogue-delivery--2026-12-09) can reuse the render and speech timings.

## Using the prompt guide with an AI assistant

Open the [Prompt Guide](https://www.clipweave.xyz/guide), choose **Copy guide for AI**, and paste the guide into your AI chat with your idea or source text. The guide asks the assistant to tell you which project to open and which field to use. Copy the single plain-text block containing the finished prompt. The paste instructions appear above the block.

| What you want to make | Project type | Paste the block into |
| --- | --- | --- |
| An original story acted out on screen | Original idea | What do you want to create? |
| A dramatized adaptation of an existing excerpt | Book scene | Your scene |
| A story, essay or passage told in voice-over | Narration | Narration prompt |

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

## Shared generations and dedicated GPU rentals

**Current behavior — 2026-12-17:** Every account now automatically uses its own
GPU, funded from its wallet and starter credit. Generate attaches or reuses an
owner-scoped rental before dispatch. Different accounts do not wait behind each
other's clips. Further jobs in the same account share its one GPU sequentially.
Standard uses the approved $1.00/hour cap and 35 TFLOPS minimum. Allocation
failures retry account-specific allocation; they never silently join the shared
pool. Insufficient funds stop launch or pause the next full-story clip. The
10-minute idle deadline still applies, followed by cleanup destruction.

Migration `20261217162029_account_gpu_for_every_render.sql` must precede the
website release. `CLIPWEAVE_SHARED_GPU_QUEUE=true` explicitly restores the old
queue for an operator rollback. It is off by default. The following paragraphs
describe that retained legacy mode, not the default user flow.

**Generate for free** joins one shared render queue. The database admits one job at a time across accounts. Each account gets one clip per turn across its projects. A full story submits its next ready clip after the previous render completes. The clip card counts active and waiting generations ahead and estimates the wait from completed renders when timing data is available.

The button reads **1 clip generating before yours** or the corresponding plural. **Estimated start** shows how long until your clip can begin. During GPU preparation, **About 12 min after GPU setup** means setup time is additional. The estimate updates as earlier jobs progress. **Estimating…** appears if timing data is missing or a render runs longer than expected.

**Preparing worker image**, **Preparing worker software** and **Preparing models** show which step is running on the GPU host. The model step counts finished files, for example **Preparing models 3/7**; before the worker reports its total it reads **Preparing models**. Parallel model downloads use the longest known remaining transfer when every pending transfer has an estimate. The MB counter appears only for your own upload.

**Rent a GPU** opens the current offer, hourly price and wallet requirement. Render GPUs come from datacenter hosts only, verified first and then cheapest, up to $1.00/hour; Fast allows up to $1.25/hour (see [GPU host selection](#gpu-host-selection--2026-12-14)). A dedicated worker can only run its renter’s jobs. An admin can also request Fast using the existing admin setting. Compatible idle model volumes are preferred before new downloads. Persistent storage retains the existing $5/month per-volume and $35/month total limits.

Each paid clip holds up to one hour of the offered price, rounded up to cents. Billing begins at allocation and covers setup and rendering. The platform absorbs render overruns above the hold and refunds failed renders. Idle time is billed separately, for up to 10 minutes across the account. The cleanup task destroys the instance and preserves its independent model volume. Release the GPU early from the clip card to end idle billing. A queued upgrade holds its free position until a GPU is allocated.

A paid story checks funds before each ready clip. A funding pause preserves finished clips. The cleanup task can resume after a top-up if an eligible replacement is available within the previously confirmed hourly rate. Users can also continue on the shared queue. An optional story render budget limits clip charges. Checkout uses the existing wallet and payment-provider configuration. The existing `CLIPWEAVE_PAID_GENERATION` switch still governs legacy tool billing.

Apply migrations `20261213000001_shared_gpu_queue.sql` and `20261213000002_gpu_rentals.sql` before deploying the frontend. The existing Vast cleanup scheduler must run for idle termination and background funding checks.

## Narration approval, sound library and plan repairs — 2026-12-14

**Approved words are the bought words.** `prepareNarrationPlan` extracts the spoken narration with an AI call. The cost dialog shows that text, and the approved request must match it exactly. The extraction could differ between calls (one run dropped a quoted question), so approval was refused every time. `stableNarrationExtraction` (`lib/server/narration-extraction-cache.ts`) saves the first extraction at `r2:audio/narration-extractions/<owner>/<project>/<sha256 of prompt>.json` and reuses it until the prompt text changes. If storage fails it extracts as before.

**Narrator list and approval state.** The narrator catalogue retries after 2, 4, 8 … seconds (max 60) on failure, refreshes when the tab becomes visible, keeps a list that already loaded, and shows "loading…" rather than "temporarily unavailable" while loading (`lib/catalogue-retry.ts`). While the narration cost dialog is open, the Story overlay reads **Waiting for your approval** with no spinner (`awaitingNarrationApproval` on `ProjectStudioView`).

**Full sound library.** The library holds 100 sounds per account; dialogue lines were saved without checking that limit. Before saving new ElevenLabs narration, dialogue or music, `makeRoomForGeneratedSounds` (`lib/server/sound-eviction.ts`) calls `comfyTR_evict_generated_sounds`. It deletes just enough of the oldest ElevenLabs **narration and dialogue** recordings that are over a day old and unused by any clip (`narrator_voice.audio.soundId`), video edit (`background_sounds`) or dialogue job updated in the last two days, then removes their stored files. Uploads and ElevenLabs music are never removed automatically. A clean-up failure only leaves the usual "library full" message.

**Director prompt repairs.** `parseDirectorOutput` now fixes three Director slips instead of failing the plan:
- `resolvePictureLabels`: a prompt writes "<Subject 2> is Grace from <Picture 2>" without attaching that image. Missing slots are filled when every picture line names exactly one project reference; attached images are never reordered.
- `reconcilePromptMode`: with no `<Picture n>` labels, a Ref2VA clip with no images, or a T2VA clip that lists images, becomes text-only.
- A text-only clip written in the image layout keeps its scene, soundscape and music, with `detailed_description` renamed to `integrated_multimodal_description` and the identity sections dropped.
- `withoutMediaLabels`: `<Audio n>` (usually the narrator's voice) and `<Video n>` become plain words, since only images are attached. Previously a clip update failed with "Only image references are supported."

## Create voice page — 2026-12-14

Voice Design and voice cloning sit in two equal columns on desktop (stacked under 900 px). Copy is shorter, the page shows **N of 10 voice slots used** from the ElevenLabs `voice_slots_used` field, and a hint explains why **Generate voice previews** is unavailable.

## Clip numbers in previews and merged videos — 2026-12-14

The clip preview player also shows the label, positioned on the visible picture (`clipNumber` prop on `ClipVideoEditor`, `.clip-number-overlay`), and the setting is now called **Clip numbers**.

The Story tab setting **Clip numbers** (project-wide, **On** by default, column `comfyTR_projects.merge_clip_numbers` from migration `20261214090000_project_merge_clip_numbers.sql`) draws "Clip N" in the top-right corner of every clip when you merge, so a played-back story can be matched to its clips. N is the clip's story position, so skipped unfinished clips leave gaps. `projectPlaybackPlan` returns `clipNumbers`, `mergeClipLabels` drops them when the setting is off, and `mergeFingerprint(plan, labels)` gives labelled exports their own file name; unlabelled exports keep the previous name. Only the video processor draws labels; the in-process fallback merge does not.

## Merge percentage — 2026-12-14

While the video processor joins the clips, **Merge videos** shows **Merging videos… 42%** and fills from the left. The processor reports `processing:NN` for finished steps (each download, each cut clip, the merge) and `uploading` at the end. `processingPercent` in `video-processor.ts` converts it, `GET /api/projects/merge` returns it as `processing.percent`, and the button checks every 3 s. Before the processor reports a step, the button reads **Merging videos…**.

The merge button stays mounted while the customer moves between Story and Clips, so progress
and the automatic download continue. `src/lib/pending-merge.ts` remembers a running merge in
that browser tab for 30 minutes; reopening the project or refreshing joins the same merge, and
the file is claimed once so it is not downloaded twice. A refresh during the download itself
needs another press.

## Render publishing and stale studio state — 2026-12-13

- `/api/renders/complete` and `/api/renders/fail` classify errors with `src/lib/server/callback-errors.ts`. Invalid input returns 400, a stale attempt returns 409, and any other database failure returns 503 so the worker retries the same upload. The real error is logged as `[ClipWeave] render complete callback failed` (or `render fail`).
- `project-store.ts` keeps a clip `validated` when the server already validated it and the page's save carries the same video URL with an older status.
- `story-run-failure.ts` hides a failed full-story run's **Full-story generation stopped** banner once the clip it stopped on (`next_position - 1`) is validated.

## Create Clip Plan timeout — 2026-12-09

Story planning can spend up to seven minutes on the Director request. The
background worker extends its claim to eight minutes before calling the Director,
leaving time to save the result. If the request times out, the saved story stays
available for another attempt. Narration planning retains its four-minute
Director request limit.

## Story dialogue framing and timing — 2026-12-09

The Director holds a steady angle on the speaking pair as they trade lines.
A new pair or a story-driven reveal can motivate a cut. Up to two main
characters share the frame at once.

Story scene planning uses a local syllable estimate with no audio API call.
At four spoken syllables per second with two seconds reserved for pauses and
reactions, the 10- and 13-second planning budgets allow 32 and 44 syllables
respectively. The server checks every clip, including replacements created by
a split. For a story plan, it partitions the exact dialogue first, asks the
Director to adapt only the affected scenes, then restores the scripted words
and assembles the required H3 headings for the selected prompt mode. Story
plans can contain up to 60 clips.

The renderer requests **11 seconds for every new story clip**, in both
individual and full-story generation. The clip editor displays that setting
as read-only. The Director's planning durations and syllable budgets still
apply when compiling prompts. Existing renders keep their original media.
Narration uses its own duration. MiniMax frame-block alignment can make the
rendered file slightly longer than the 11-second request.

The [Prompt Guide](https://www.clipweave.xyz/guide) covers the writing format,
including exact dialogue and reference handles in scene visuals. The Director
can suggest missing images for both speakers and visible main-character
listeners. It reuses the same character suggestion across clips when possible.

## Standard and Fast generation — 2026-12-09

Standard is the default and continues to use the existing Vast recruitment
pool. Continued clips inherit generation speed from the first clip of the take.
The clip detail locks duration, quality and generation speed while a render is
active. For admins, Fast selects eligible datacenter GPUs up to **$1.25/hr**, favoring
advertised download speed.

The live Standard worker-group cap is **$0.70/hr**, stored in Vast's
`dph_total` filter. Account GPUs replace it with the **$1.00/hr** code cap
(2026-12-18). Standard temporary-disk workers require at least **120 GB**
and **96 GB** of system RAM. Render workers default to a 30-minute idle window
after the last render, subject to deployed configuration and the worker's
storage mode. Startup progress reports completed model files. A transient
health reconnect is shown as **Connecting back to GPU**.

## Project deletion and autosave — 2026-12-09

Deleting a project waits for its current browser save to finish. Later saves
from that tab skip the deleted ID. A tab that previously loaded the project
stops saving when its database row is gone, preventing stale saves from
recreating the project or attaching references to a missing parent.

## Script-aligned subtitles — 2026-12-09

Automatic subtitles use the compiled prompt's spoken dialogue verbatim. The
transcript supplies timing. Matching words keep their timestamps, while
unmatched script wording is placed over the surrounding detected speech. A
clip without scripted dialogue or measured speech does not get automatic
captions. Saved subtitle edits keep their existing wording.

## ElevenLabs character dialogue — 2026-12-09

Dialogue conversion runs automatically when the server has an ElevenLabs API key.
Deploy the updated media processor before the web build so exports support dialogue
replacement regions. The database recovery schedule processes new H3 outputs
independently of GPU workers.

The compiled prompt supplies the exact words and speaking order. Worker
transcript timestamps, or Scribe word timestamps when they are unavailable,
supply each line's original speech window. OpenAI identifies the scripted
speaker and delivery cue, and Eleven v4 synthesizes the line using that
character's voice. Eleven v4 has no exact-duration setting. ClipWeave measures
the generated speech and fits it to the original window with FFmpeg's
pitch-preserving `atempo` filter. Each line starts at its measured timestamp.
Individual syllables can land differently. A second recovery pass mixes the ready tracks into the
saved clip for playback, downloads and story export, preserving captions,
cuts and existing background audio. The original render can play while
dialogue processing is underway, and the next clip can start rendering. The
clip card and Sounds tab show dialogue progress with purple text and an
animated blue waveform. The waveform stays still when reduced motion is
enabled. The open editor refreshes the saved mix when it arrives. If you already have unsaved edits,
reopen the editor to load the new revision.

The Sounds editor exposes each dialogue placement. Removing one and saving
restores native audio in that region. Mixed ambience underneath a converted
turn may be lost. Unconverted turns keep their native audio. The workflow
applies to new renders and preserves the original video file and Qwen samples.

Default voices are George (JBFqnCBsd6RMkjVDRZzb) and Sarah
(EXAVITQu4vr4xnSDxMaL). Server overrides are ELEVENLABS_DEFAULT_MALE_VOICE_ID
and ELEVENLABS_DEFAULT_FEMALE_VOICE_ID. The shared ElevenLabs credit guard
reserves up to two credits per synthesis input character, including delivery
cues, plus 20 credits per second when Scribe is needed. Actual provider costs
vary. ClipWeave adds no wallet debit for automatic dialogue.

Run node --use-env-proxy scripts/migrate-elevenlabs-voices.mjs from frontend/
for a dry run. Add --apply --limit=1 for a staged run. The script selects the
first valid preview in provider order. Use --private=<UUID> only for a private
legacy voice with migration permission. The script verifies existing provider
IDs and preserves legacy UUIDs, assignments and samples. Reconcile uncertain
paid stages before retrying.

## Describe/Enhance: direct GPU rental, stuck-job cleanup, mobile cards — 2026-12-08

**Direct rental.** Describe/Enhance no longer use Vast's serverless
autoscaler. `lib/server/tool-direct-worker.ts` rents the cheapest 16 GB+ GPU at
$0.35/h or less (no China machines, reliability >= 0.97), checks the worker over
authenticated HTTPS (port 18290, same secret/certificate as the render worker)
and submits jobs to it directly; the worker replies `202` and reports through
`/api/tool-jobs/[id]/callback`. Allocation is serialized by
`comfyTR_tool_worker_allocation`. Idle (10 min), stopped, failed or never-ready
(45 min) workers are destroyed by `/api/cron/tool-workers`. Details:
`workers/unified/README.md`. A job waits up to 45 minutes for a cold worker
(`TOOL_BOOT_TIMEOUT_SECONDS`).

**Stuck jobs.** `comfyTR_tool_jobs.worker_metadata` was missing, so every
submit's `queued` update failed and jobs stayed `submitting`. The column now
exists (server-only), submit routes check the update, and
`clearStaleToolJobs` fails and releases jobs stuck in `submitting` (5 min) or
waiting past the boot timeout, before each submit and on status polls.

**Render timeout.** A render whose worker reported ready within the last 10
minutes keeps the 90-minute startup window (it failed at 60 minutes one second
after its worker became ready).

**Mobile cards.** Describe/Enhance cards stack on phones; the preview video is
pinned to its box so portrait videos no longer cover the actions.

## Render logging, debug-log switch, $0.55 Standard cap — 2026-12-07

**Shared debug log switch.** `src/lib/debug-log-config.ts` exports
`DEBUG_LOG_TO_SUPABASE`. When `false`, nothing is written to
`comfyTR_debug_logs` (console/server output still prints) and workers are not
given the log address. Browser code logs through `lib/debug-log.ts`
(`toolDebug`); server code through `lib/server/debug-log.ts` (`debugLog`,
`logRouteCall`), which scrubs URL query strings and secret-looking keys.

**Video generation logging** (sources in the table): `browser:render` (generate
click, submit response, each status/stage change, failures);
`server:render` (`submit` for every call, `status_poll`/`dispatch_continue`
failures only); `server:render-dispatch` (one row each time a queued job's
dispatch *outcome changes* — waiting for turn, `no_worker:<reason>`,
`dispatch_error:<message>` — plus `assigned`, `accepted`, timeouts and funding
failures); `server:render-allocation` (offer chosen, instance created or failed,
launch failures, missing volume); `server:render-callback` (`complete`, `fail`,
progress `stage_changed`). Dispatch errors were previously only in the VPS
console.

**No GPU message.** When the managed router finds nothing to rent it now reports
`offer_unavailable` (it used to say `provider_not_ready`), shown as "No GPU
available · try again later".

**Historical Standard price cap of $0.55/h.** The cap lives only in Vast worker group
48221's `dph_total` filter. On 2026-12-07 no offer matched at $0.45/h (30 GB+
VRAM, 96 GB+ RAM, reliability >= 0.98), so renders queued without a GPU. Change it
with `NEW_MAX_DPH=0.55 node scripts/update-standard-price-cap.mjs` (`DRY_RUN=1`
to preview); only `dph_total` is touched.

**Describe/enhance thumbnails** use the frame at 10% of the duration (1 s
minimum) instead of 0.1 s; videos that fade in from black showed black cards.

## Describe and enhance dispatch fixed; shared debug log — 2026-12-07

Describe and Enhance jobs never reached a worker. Causes found in code:
the dispatcher POSTed the job straight to `run.vast.ai/route/<id>` instead of
using Vast's route-grant protocol; the payload had no `tool_kind`, which the
unified worker requires; the direct-route fallback needed port 18290, which the
tool image does not expose; and cold boots were failed after 3 minutes.

`lib/server/tool-job-dispatch.ts` now follows the `vastai` 1.8.0 SDK
(`vastai/serverless/client`): `POST /route/` with the endpoint's own key and
`{endpoint, api_key, cost, request_idx, replay_timeout}`; while no worker is
ready the router's `request_idx` is stored in `worker_metadata.route_request_idx`
and passed back on each status poll. Once a grant has a worker `url`, the job is
sent to `${url}/process` as `{auth_data, session_id, payload}` with
`tool_kind` (`describe` / `video-enhance`). That request stays open for the whole
job and is not awaited by the API route; callbacks drive progress, and the
final reply is applied as a backup through `lib/server/tool-job-updates.ts`
(shared with the callback route; settle/release RPCs are idempotent). The unused
direct-TLS path was removed. Boot timeout is now `TOOL_BOOT_TIMEOUT_SECONDS`
(default 1200). When `TOOL_JOB_CALLBACK_SECRET` is set, callback URLs carry a
per-job HMAC `token` so workers need no secret of their own.

Diagnostics: server events are logged as `[tool-dispatch] <event> {json}` and
browser events from both studios as `[describe]` / `[enhance]`. Both are also
written to the shared `comfyTR_debug_logs` table (see `supabase/README.md`);
turn this off with `DEBUG_LOG_TO_SUPABASE` in `src/lib/debug-log-config.ts`. Not yet run end-to-end against a live Vast
worker: type-checked, and the worker failure callbacks tested locally.

## Stale sign-in session surfaced as a raw Postgres error — 2026-12-06

"Update all prompts" (and other actions that save the project directly from
the browser via `persistProjectNow`/`saveAccountProject`) threw a raw
`permission denied for table comfyTR_projects` toast. Checked the actual
database: RLS policy and column-level grants for `comfyTR_projects` are
correctly configured for the `authenticated` role (verified directly against
production), so this was never a data/permissions bug. `anon` has zero grants
on that table, and Postgres returns exactly this error (SQLSTATE 42501,
"permission denied for ...") when a query reaches the database under the
`anon` role instead of the signed-in user — which happens when the browser's
Supabase session is missing or has gone stale (e.g. a tab left open/
backgrounded for a long time), causing requests to fall back to the anon key.

Fix: `lib/error-message.ts`'s shared `errorMessage()` helper (used by all of
`studio.tsx`'s toasts) now recognizes this specific Postgres error class
(SQLSTATE `42501`, or a message starting "permission denied for
table/relation/column/function/sequence") and shows "Your session has expired.
Please refresh the page and sign in again, then try that again." instead of
the raw database string. The original error is still logged to the console
(`console.error`) for debugging. No other error class is affected — an actual
RLS ownership rejection fails with a different message and is unchanged.

Syntax/type-checked only; not reproduced against a live expired session in
this sandbox.

## Studio UI improvements — 2026-12-06

Story tab settings: Quality dropdown and default Subtitles checkbox added;
Visual direction dropdown hidden (Match my references is the default).
Settings icon added to the SET THE MOOD heading.

Reference preview modal: voice icon overlay removed (redundant with the
voice status bar below the image). Image prompt label added above the
description. Read more/less toggle right-aligned. Image constrained with
min-height wrapper to prevent layout shift. Preview state now updates
after voice assignment.

Project references modal: sticky header (upload, filters, search) and
sticky footer (count, Done). Title and intro scroll away. Filter tabs
are a single-line scrollable row; search field fills remaining space.
Mobile: full-width filter tabs and search on separate rows. Settings
icons z-index below sticky sections. Check circle ellipse fix.

Reference card images use object-position: center top for better
character framing.

ElevenLabs music generator: accordion removed, panel always open.

## Director chain-break guidance for continuesPrevious — 2026-12-05

The director's `continuesPrevious` decision now has explicit rules about when
to break a chain (set `false`): character switches where the previous clip
ends on a different character's face, jump cuts to a completely different
camera angle or distance, and new characters who were not visible in the
previous clip's final frame. When continuing IS appropriate, the guidance
instructs the director to frame the previous clip's ending to include
everything the next clip needs — wide shots, all relevant characters in
frame, compositions that lead naturally into the next beat.

## Audio pair-decode upgrade for first clip in continued chains — 2026-12-05

Companion to the same-named fix in `workers/video-render/README.md`. The
H3 audio VAE produces near-silent output for a solo clip decode but
meaningful audio for a concatenated pair. When clip 1's pair decode reveals
that clip 0's cached audio is near-silent compared to the pair version
(3x energy ratio), the improved audio is now written back to the cache
across all three code paths in `motion_context_disk.py`, and the committed
preview is invalidated to rebuild with the corrected audio.

## Describe and video-enhance workers fixed to match R2-mirrored models — 2026-12-05

Both `workers/video-describe` and `workers/video-enhance` were code-complete but
never actually worked: `describe/handler.py` defaulted `WHISPER_MODEL_ID` to
`distil-whisper/distil-large-v3` (never mirrored to R2 — `openai/whisper-large-v3`
was) and loaded Qwen3-VL-8B-Instruct with `Qwen2_5_VLForConditionalGeneration`
(the wrong class — Qwen3-VL is architecturally distinct from Qwen2.5-VL).
`video-enhance/handler.py` loaded SeedVR2 via
`diffusers.DiffusionPipeline.from_pretrained("Comfy-Org/SeedVR2")`, but that
HF repo is a raw ComfyUI-node weights layout (no `model_index.json`) — this
could never have succeeded.

Fixes: `describe/handler.py` now defaults to `openai/whisper-large-v3` and
loads the VL model via the generic `AutoModelForImageTextToText` (with
`transformers>=4.57.0`, the release that added Qwen3-VL support).
`video-enhance/handler.py` no longer hand-rolls SeedVR2 inference; it vendors
and shells out to `numz/ComfyUI-SeedVR2_VideoUpscaler`'s standalone
`inference_cli.py` (confirmed ComfyUI-independent), staging the DiT GGUF +
VAE weights R2-first with an `AEmotionStudio/SeedVR2-models` HF fallback,
then re-muxes the original audio back on since the CLI only touches video.
Trade-off: unlike describe's resident models, SeedVR2 now reloads per job
(the CLI has no server mode) — correctness over that performance cost, since
the prior code never ran at all.

Still outstanding, not done in this pass: merging `describe` and
`video-enhance` into one worker image (`TOOL_KIND`-dispatched, as discussed
when they were first scoped), and actually deploying Vast Serverless
endpoints for either — `VAST_VIDEO_ENHANCE_ENDPOINT_ID`/
`VAST_DESCRIBE_ENDPOINT_ID` are still unset, so both APIs 503 regardless of
these code fixes. None of this was run end-to-end against a live GPU in
this session — syntax-checked and reasoned through only.

## Full-Story OOM and missing per-clip audio — 2026-12-05

**Problem 1:** a Full-Story render at High quality OOM'd on the Standard
(24 GB) pool (`torch.OutOfMemoryError`, `Device limit: 23.52 GiB`, `Free:
1.75 MiB`). `docs/VAST_OPERATIONS.md` already noted Draft quality alone
peaked near 23.5 GB, so High quality (0.9 MP vs Draft's 0.4 MP) had no
headroom, especially as VRAM accumulated clip-to-clip across a multi-clip
story with no reclamation between them. **Fix:** `workers/video-render/extender.py`
now calls `gc.collect()` + `comfy.model_management.soft_empty_cache()` after
each clip's generation tensors are released, in both the FL2VA and Ref2VA
sampling loops, instead of relying on a bare `del` (which only drops the
Python reference and leaves PyTorch's caching allocator holding
reserved-but-fragmented blocks). A companion ops script,
`frontend/scripts/update-standard-vram-filter.mjs`, raises the Standard
pool's `gpu_ram` search filter from 24 to 30 GB — written but **not yet run**,
since it needs a `VASTAI_API_KEY` this session didn't have.

**Problem 2:** previewing clips 1 and 2 of a Full-Story render in the Studio
showed clip 1 with no audio, and clip 2 playing without its own audio either.
Root cause, in `workers/video-render/motion_context_disk.py`'s
`cache_full_batch_ref2va_segment()`: non-tail clips are intentionally deferred
during generation (the embedded preview blob can only be rewritten safely at
the physical tail), but caching a clip's audio required the *immediately
preceding* clip's audio to already be cached (it's decoded as a continuity
pair, not standalone) — so no clip ever had a predecessor with cached audio,
and every clip's audio was silently skipped during the normal generation
loop. It only self-healed later, when Final Decode's
`_ensure_ref2va_audio_cache()` ran a full ordered backfill on Merge/Export —
which is why the final merged video sounded right even when Studio previews
didn't. **Fix:** when the preceding clip's audio is missing, the function now
calls that same ordered backfill (`count=idx`) to catch it and anything
before it up first, before giving up on the current clip's audio. Not run
end-to-end against a live ComfyUI/VAE environment — only traced through the
code and syntax-checked; flag it if Studio clip audio is still off after
this.

## AI Edits backend persistence — 2026-11-25

Uploaded videos and marked sections now survive navigation. Videos are uploaded to
R2 via a signed-URL flow (`POST /api/ai-edits/videos`), and sections are saved to
Supabase with a debounced auto-save (1.2 s after the last change). On mount the
component loads all persisted data for the project.

New tables: `comfyTR_ai_edit_videos`, `comfyTR_ai_edit_sections` — migration in
`supabase/migrations/20261125000001_comfytr_ai_edit_persistence.sql`. Both tables
have RLS policies scoped to the owner. The store module lives at
`src/lib/ai-edit-store.ts`.

## AI Edits page and section editing UX — 2026-11-25

AI Edits is now a dedicated navigable view at `/studio/ai-edits` with its own
Next.js page route (`src/app/studio/ai-edits/page.tsx`), sidebar entry and banner.
Previously it was only accessible as a dialog trigger from the projects list.

Section boundary editing has improved visibility:

- Timeline drag handles are wider (14px) and show a visible green grip bar via a
  `::after` pseudo-element, making them easier to target for drag-to-resize.
  Handles protrude 7px beyond section edges so they don't overlap the section body.
- "Set from playhead" buttons are styled as proper pill buttons with a Crosshair
  icon, green background and border, replacing the previous underlined text links.
- Anchor labels renamed from "Start/End anchor" to "Start/End frame" for clarity.

FL2VA frame-snapping (`L % 17 === 3`, minimum 37 frames) and overlap checking
remain enforced on both drag and playhead-set operations.

## Mixpanel analytics — 2026-11-22

Product analytics use Mixpanel (`mixpanel-browser`). The SDK initializes eagerly
at module load with automatic page-view tracking and XHR transport. The token is
`NEXT_PUBLIC_MIXPANEL_TOKEN`, supplied through `CLIPWEAVE_PUBLIC_BUILD_ENV` at
Docker build time. Debug mode is enabled in development; production runs silently.

Tracked events: `project_created`, `clip_render_requested`,
`full_story_render_requested`, `reference_uploaded`, `video_edit_saved`,
`audio_generated`, `background_sound_uploaded`, `project_export_downloaded`,
`wallet_checkout_started`. User identity is set on login and cleared on logout
(`account-actions.tsx`). The initialization module is `src/lib/mixpanel.ts`.

## Realtime reference streaming and auto-revision — 2026-11-10

After a clip plan finishes, the Director automatically generates DALL-E reference
images for every suggested subject. As each image is inserted into
`comfyTR_project_references`, a Supabase Realtime `INSERT` subscription streams
it into the library without a page refresh. The studio subscribes while
`generatingRefs` is true; `generatingRefs` is set unconditionally when any plan
job completes, so the subscription window is never missed even when the server
finishes generating images before the client reloads the project.

After all suggested references are attached, `scheduleAutoReferenceRevisions`
enqueues a director revision for each affected clip. The revision adds
`subject_definitions` and `<Picture N>` tags, and converts `T2VA` prompts to
`Ref2VA` format. The idle-check timer (`nextIdleCheck`) is reset to `0` after
each revision job completes so the next queued revision is detected immediately
rather than waiting up to 60 seconds.

**FK constraint fix (2026-11-10):** `saveAccountProject` now uses `upsert` with
`ignoreDuplicates: true` (conflict key `project_id,reference_image_id`) instead
of `insert`, preventing duplicate-key errors when the admin auto-attach and a
concurrent client save write the same row. The `existingRefs` query also filters
by `owner_id` for explicit ownership isolation.

**Migration applied:** `supabase/migrations/20261110000001_comfyTR_project_references_realtime.sql`
enables `REPLICA IDENTITY FULL` and adds `comfyTR_project_references` to the
`supabase_realtime` publication. Apply this to any new Supabase project before
deploying; run the SQL directly in the Supabase SQL editor if the MCP token is
for a different account.

## Narration-plan schema reliability — 2026-11-10

The Director returns creative suggested-reference data only. Image-generation
lifecycle state is maintained by the application after planning, rather than in
the strict AI response schema. This prevents a narration plan from failing
before its durable result can be committed.

Resolved suggestion images are linked both to the project and to their
requesting clips, preserving existing per-clip references.

## Suggested-reference attachment reliability — 2026-11-10

The Studio saves new planned clips before requesting automatic suggested-reference
attachment. Every unresolved suggestion persists a creation state, so users see
when an image is being created and get a safe error plus **Retry suggested images**
if the attempt fails. Retrying does not recreate the clip plan. Successful images
are saved to the owner's reference library, linked to the project, and removed from
the blocking suggestion list. Attachment errors from embeddings, image generation,
R2 upload, database insertion and project linking are logged rather than silently
ignored. This requires deployment of the matching frontend/server changes.

## Local narration-plan recovery — 2026-11-10

Local development recovers both Director revisions and narration-planning jobs
every 30 seconds. Once a narration plan is accepted, it survives closing the
Studio tab. Restart the dev server after pulling this change. Production retains
the existing `/api/cron/director-jobs` recovery route for both job types.

**Project covers (2026-11-04):** Cards prefer the project/reference image. Without an available image, they display the first frame of the earliest generated project clip, paused without autoplay. Video previews load near the viewport; missing or failed media keeps the placeholder. No generation or database changes are required.

**Flutterwave + Hookdeck (2026-11-04):** Separate authenticated LIVE/TEST processing is deployed. The real provider sandbox-card flow reached Hookdeck HTTP 200 and exactly one sandbox ledger entry; concurrent webhooks/browser returns added no duplicate credit. All 17 original payment records remain in their original provider/status groups.

- LIVE POST + browser GET: `https://www.clipweave.xyz/api/payments/flutterwave/complete`, routed from `https://hkdk.events/rvxd6w7zvy13sx`.
- Authenticated TEST checkout: POST `https://www.clipweave.xyz/api/payments/flutterwave/test`.
- TEST POST + browser GET: `https://www.clipweave.xyz/api/payments/flutterwave/test/complete`, routed from `https://hkdk.events/ci67u61ic0a9za`.
- Private runtime requirements: `FLUTTERWAVE_SECRET_KEY_TEST`, `FLUTTERWAVE_WEBHOOK_SECRET_HASH_TEST`, `FLUTTERWAVE_SECRET_KEY_LIVE`, `FLUTTERWAVE_WEBHOOK_SECRET_HASH_LIVE` in `/opt/clipweave-web/.env` (0600). Hookdeck API credentials remain local administration settings; no payment secrets belong in build arguments or images.
- TEST uses separate orders, balances and ledger with verified owner/order/product/account-email metadata. Normal checkout remains LIVE. Spacivo routing, shared hashes and the merchant LIVE URL were preserved.
- Rollback must retain the database isolation guard and durable receipts. Real-money LIVE qualification still needs explicit authorization; old TEST checkouts may need restarting, and other legacy TEST payment formats remain unqualified.

See the [deployment evidence, filters, retry/replay and rollback guide](../docs/handoffs/2026-11-04-flutterwave-hookdeck.md).

**Deployment retention (2026-11-04):** Successful ClipWeave deployments keep the current image and one previous image for rollback, then remove older revision tags. See the [retention policy and verified disk cleanup](../docs/handoffs/2026-11-04-image-retention.md).

## Owner environment editor — 2026-11-03

The owner can manage website runtime variables at `/admin/environment`. Existing values stay hidden. Changes use a restricted host helper, atomic private files and a checked blue/green restart; public build settings remain rebuild-only. See [operations and security details](../docs/handoffs/2026-11-03-environment-editor.md).

**VPS dashboard:** Owner-only deployment and resource monitoring at `/admin/vps`. See the [monitoring operations guide](../docs/handoffs/2026-11-03-vps-dashboard.md).

**Website VPS migration (2026-11-03):** The public website now runs at https://www.clipweave.xyz on `216.158.233.6`, with valid HTTPS, protected runtime variables and automatic GitHub deployments. Video processing, the dispatcher and small audio utilities now execute off Vercel. See the [deployment, verification and rollback record](../docs/handoffs/2026-11-03-website-vps.md). Vercel automatic Git builds are disabled; its last deployment is retained for rollback.

**Video offload integration (2026-11-03):** [asynchronous processing, configuration and GitHub deployment](../fastapi_video_procrossing_backend/OFFLOAD_DEPLOYMENT.md). Live edits, captions, narration muxing and merges now use the VPS. Synthetic 720p verification passed; backend updates deploy from `main`.

## Background narration planning — 2026-11-03

Create clip plan + narration extracts the speech and requests credit consent before queueing durable, owner-scoped work. After the background confirmation the browser may close. Server jobs reuse saved narration, compile and validate the plan, then atomically replace clips; returning to the project reloads the server result. The existing one-minute Director cron recovers queued/expired jobs. Two leased attempts and a shared three-job default cap bound recovery alongside clip revisions. Unknown audio outcomes are not repurchased automatically.

Planning preserves newer project edits, reference ownership and active renders. An older tab cannot delete newly saved background clips. Recovery metadata and job inputs are service-only; authenticated users can read only their status receipts. Applied migration versions: `20261103080149`, `20261103080300`, `20261103080502`. Focused tests cover disconnected completion, duplicate admission, stale tokens, changed edits, atomic rollback, shared concurrency and stale-tab saves. Live SQL smoke checks were rolled back without generating paid media. Browser-extension end-to-end testing was unavailable in this session.

## Narration-based ElevenLabs estimate — 2026-11-03

Creating a narration clip plan first extracts the spoken script, then shows the ElevenLabs character count and conservative credit ceiling. Visual/production directions are excluded. No audio purchase starts before confirmation, and the confirmed text must match a fresh extraction; changed narration requires a new estimate. Existing saved-audio reuse and credit guards remain in place.

## Failed GPU container startup recovery — 2026-11-02

The startup watchdog now recognizes explicit provider container-creation errors on contracts left in `created`, including OCI/CDI GPU attachment failures. It uses the existing leased replacement, host cooldown and budget controls without requiring readable container logs. Ordinary created contracts remain protected; fresh provider details and active assignments are rechecked before removal. Twenty focused tests, the production build/TypeScript and targeted lint passed.

## Vast recovery rollout — 2026-11-02

The final worker build [41519448806](https://github.com/DDstar1/Comfy__Video_Creator/actions/runs/41519448806) passed cold runtime startup, cached offline startup, worker checks and CPU transcription. The production image pin is now `vast-slim-5bf39d57cd71@sha256:c1868ad528a42554d869d647aa1aea839562101fe5c7ac2919741e84b4664787`. This change also makes idle cleanup respect the profile maintenance lease, including a final check before provider stop/delete.

Rollout commit `b1bbdf8d37e8afbda5730dee76e123128901e978` passed both Vercel deployments; production completed at 20:45:45 UTC. The exact matching temporary Standard maintenance lease was released, and production cleanup returned HTTP 200 with no removals or budget lock. See [the cloud continuation record](../docs/handoffs/2026-11-02-cloud-resume.md) for live status, evidence and limits. There are zero GPU instances at the latest inventory check; publishing an image does not start a worker. Dynamic VRAM remains enabled. Strict repeated/continuation qualification after the export patch, customer-sized jobs and Enhanced BF16 remain unverified.

## Lightsail processor handoff (2026-11-01)

Selected host: `ubuntu@18.130.60.168` (`deriv_backend`, London), shown with 1 GB RAM, 2 vCPUs and 40 GB SSD. Installation has **not** been performed; this assistant's workspace could not reach SSH. The coding agent already has VPS access. Follow the [Lightsail deployment guide](../fastapi_video_procrossing_backend/LIGHTSAIL_DEPLOYMENT.md) and [coding-agent prompt](../fastapi_video_procrossing_backend/CODING_AGENT_PROMPT.md). Adapt the backend's default 3 GB worker limit before using this 1 GB host. Deploy and verify in isolation; production routing remains unchanged until cutover work is explicitly requested.

## Video controls and caption containment (2026-11-01)

The editor sizes the subtitle wrapper to its preview grid row so native playback controls remain above the tools. Captions are positioned within the actual contained video picture, including portrait footage with side bars, and use smaller preview/export text. New caption presets preserve approved-script punctuation when spoken tokens match exactly, capitalize the opening letter and add missing terminal punctuation; saved caption wording remains editable.

## Compact editing and Vast storage ceiling (2026-11-01)

Video editing keeps Trim, Sounds and Subtitles on one row with compact controls and clearer spacing. Subtitle start/end fields share a row on phones. Sound settings use the same identity colour as their timeline segment. The bottom action bar contains Preview edits and Save edit; Restore original video is an accessible overlay at the video's top right, and Cancel has been removed.

Persistent model volumes now have a hard $5/month ceiling per volume, conservatively projected over 744 hours. Unknown or higher prices are excluded from new cache selection and creation, independently of the existing account-wide budget. GPU hosts with expensive persistent storage can use sufficient temporary instance disk instead; this disk is removed with the worker. Existing expensive volumes are not deleted automatically and keep incurring provider charges until removed.

## Narration and caption refinements (2026-11-01)

Narration engine and voice share equal-width Story fields. Voice options show names only, motion continuity follows frame shape, and notifications use a distinct dark style. Story offers whole-project clip-plan and narration recreation; per-clip narration preparation has been removed.

Canonical platform voices converted through ElevenLabs are shared narration choices across accounts and excluded from personal saved voices. Sharing uses protected conversion receipts matched to the canonical platform description and an existing provider voice; private clones and recordings remain private. Native “Generated narrator” provides no fixed audio identity, so separate MiniMax clips may sound different even when both inherit it. Select a named reference or ElevenLabs voice in Story for consistency.

New subtitle presets group complete sentences for portrait and landscape, with small bold outlined captions that wrap naturally. This supersedes earlier one-word/four-word preset notes below. Existing saved captions and rendered videos are not automatically regenerated.

## Story-level narration recreation — 2026-11-01

Narration engines, voices and spoken wording are changed in Story. Projects with
an existing narration plan expose Recreate clip plan (plus narration for
ElevenLabs), including after engine/voice/story edits. Recreating explicitly
confirms replacement of existing clips/video links before planning and retains
the existing ElevenLabs credit consent and immutable audio reuse guards.

The full Story narration is measured and partitioned before clips are planned,
avoiding per-clip audio generation against stale native-engine durations. Clip
cards offer playback and Go to Story, not Prepare/Update narration purchases.
The authenticated per-clip POST returns 409 without calling ElevenLabs. Clip
visual revisions must preserve the existing narrator words; changing them directs
the user to Story. Active renders block whole-project replanning. Other project
types retain their existing plan-once behavior. No paid generation was tested.

## Prepared FastAPI processing backend — 2026-11-01

`fastapi_video_procrossing_backend/` contains a standalone API, durable local
SQLite queue, processing worker, FFmpeg operations, R2 storage adapter, Docker
Compose setup and tests. It is not deployed or wired into any existing jobs.
Current Vercel processing remains unchanged until the VPS is provided and the
cutover is explicitly performed. See that folder's README for the API contract,
security boundaries, limits and deployment/migration checklist.

## Editable subtitles — 2026-11-01

Edit video now has Trim, Sounds and Subtitles tabs. Captions default on per clip;
portrait/square presets show one word, landscape up to four. Wording, numerical
timing and draggable timeline edges are editable. Position defaults bottom-centre
(20% safe margin for portrait, 10% for landscape), with Top/Centre/Bottom choices.
White text has a dark outline. Captions are previewed on the original video and
burned into saved exports; disabling captions removes only ClipWeave's added text.
User instructions asking MiniMax for its own subtitles are preserved.

ElevenLabs captions reuse validated immutable manifest word timings, restricted
to the clip's audio segment and shifted to clip-local time. Native render workers
use WhisperX 3.3.4 small with word alignment and Silero VAD in an isolated CPU/int8
environment after rendering, before original audio is muted. Default provisioning
downloads small and English alignment models; other alignment languages load on
demand. Model/dependency caches follow the existing mounted or temporary disk.
No diarization is used. Invalid/unaligned words are omitted, never given guessed
timestamps. Caption preparation and transcription failures leave native video rendering
available, with a subtitle status rather than a render failure.

Caption settings are source-version scoped in clip_video_edits.subtitles, saved
through the existing owner/source/revision compare-and-swap RPC. Cuts rebase
caption timing on export. A bundled DejaVu font/license makes export independent
of host fonts. Old edit clients preserve saved subtitle settings. Original videos
remain unchanged. The subtitle migration has been applied; RLS and service-only
commit permissions are retained.

Rollout: new ClipWeave-managed H3 allocations pin the tested slim image
`vast-slim-116046ea8173@sha256:ca26547297ec06f9f7556d16d0b8de25fc2e0f60ae906bc2f401eb493ea369af`.
Its build passed cold startup, offline cache reuse and actual WhisperX model/CPU
transcription checks (Actions run 41276434015). A separate local CPU check returned
37 timed words from the existing Callum recording. The pin applies to ClipWeave's
H3 templates; custom/Qwen images and existing rented workers are not modified.
Provider groups, hardware filters, rental budgets and concurrency limits remain
unchanged. Live inventory was empty when enabling the pin; no worker was rented,
restarted or deleted for verification. ElevenLabs timing needs no new GPU image.
No paid render, TTS or GPU rental was started as a deployment test.

Hosting: a Linux VPS can run the Next.js app and a durable FFmpeg/background queue,
while Supabase, R2 and Vast stay external. Keep API requests separate from queued
jobs, with supervised workers, TLS, monitoring and backups. No hosting migration
has been performed. A 4-vCPU/8-GB VPS is a reasonable small-traffic starting point;
measure encoding concurrency and memory before scaling.

## Narration prompt revision correction — 2026-11-01

Explicit quoted narration introduced with timing directions such as “the off-screen
narrator begins promptly” now counts as assigned speech. This fixes the false
“added speech” rejection seen in project 83bb3639-4b80-4733-8229-3152eadd7fc7.
Exact-word matching and validation against genuinely unassigned speech remain.
No paid generation was started to verify this fix.

## Sound identity colours — 2026-11-01

Edit video → Sounds hides the Remove control for narration placements; other
sounds retain their Remove control.

Sound cards and timeline segments share a stable colour derived from the saved
sound ID. Names and numbered badges remain visible alongside the colours. Reordering placements
does not change their colours, and repeated placements of one sound match.

## Prompt editing tabs — 2026-11-01

Edit prompt opens Quick edit for change requests, with a Full prompt tab for
direct scene-brief editing. Switching tabs retains drafts. Submitting either tab closes the modal automatically. Progress appears centred
on the clip card at 70svh while the server job continues; failures remain on the
card (and in the modal if reopened). The change-request field no longer occupies
the clip card.

## Prompt update visibility — 2026-11-01

Clip options always remain visible, including ElevenLabs projects; the More clip
options disclosure has been removed.

The revision text area has a subtle border, light field background, padding and
a visible focus outline. Its placeholder uses the shared 0.6 opacity.

While updating a prompt, the clip editor animates to 70svh and scrolls into view.
The original editor height returns afterward; reduced-motion preferences are respected.

## Browser render alerts and prompt button — 2026-11-01

The studio top bar has an opt-in render-alert bell. Permission is requested only
when clicked. The preference is saved per account in that browser. Alerts cover
GPU/startup stages, rendering, saving, completion, failure and cancellation;
step/percentage polling does not create repeated alerts. Bounded receipts and
Web Locks deduplicate delivery across reloads and tabs where supported. Historical
terminal jobs are not replayed when opening a project. Notifications contain
project/clip names and safe stage labels, never raw worker diagnostics.

Keep ClipWeave open for delivery; background tabs can be paused by the browser.
This is not closed-browser Web Push. A display/click-only service worker opens
the project's Clips tab; it adds no fetch caching, push subscriptions or database
schema. Denied permissions and unsupported browsers show guidance, and the bell
can turn alerts off. Supported browsers require a secure context.

The enabled Update prompt button now has a dark green fill, white text, raised
shadow and a pressed state. Disabled buttons remain subdued; keyboard focus and
reduced-motion preferences are respected.

## Persistent storage with temporary-disk fallback — current policy

GPU allocation checks Vast's live volume inventory and current prices. It prefers
an eligible existing model volume and buys a new one only within the shared
$35/31-day persistent-storage cap. If that storage cannot be admitted, it uses
the GPU's temporary disk instead of blocking the render. Standard reserves at
least 120 GB temporary disk; Enhanced reserves at least 160 GB, including runtime
and output headroom. GPU price limits, 96 GB RAM minimum, verification priority,
failed-host exclusions and concurrent-worker limits remain enforced.

Temporary workers use authenticated HTTPS/protocol 2 with an explicit storage
mode, no volume_info or /data mount guard, and the same model provisioning path.
They are deleted after idle rather than kept as stopped caches; their models must
be downloaded again on a later rental. Existing mounted workers are not migrated.
Current holdings/prices come from validated complete API inventories. Saved state
coordinates leases and uncertain purchases; confirmed allocations keep only a
two-minute visibility receipt, then settle, and
historical cost notes do not override live inventory. No test rented a GPU.

## Confirmed deleted-worker budget reconciliation — 2026-10-31

Allocation now confirms missing legacy instance contracts through Vast's detail
endpoint before releasing their saved disk cost, under the shared budget lease.
An empty instance list alone never releases a commitment; rate limits, errors and
ambiguous detail responses retain it. Confirmed releases get a durable audit event.
The $35/31-day cap, 96 GB RAM minimum and verification priority stay unchanged.
Queued renders now show a storage-budget blocker instead of only Looking for a GPU.

## Suggestion deletion persistence — 2026-10-31

Reference removal now saves immediately through the shared project-save queue.
Full-story generation flushes that queue before reloading clips or starting work.
Unchanged suggestion lists are omitted from later status/autosave updates, so an
older tab cannot restore removed cards through an unrelated save. Realtime events
preserve pending local suggestion edits, and lost revision matches report a save
conflict instead of claiming success. No schema change or render restart is needed.

## Reference suggestions — 2026-10-31

The **Suggested references** section uses a horizontal, scroll-snapping strip instead
of stacking vertically. Mobile users can swipe between cards; the strip also
supports keyboard scrolling. Upload, library selection and removal stay on each
card. Each card has a top-right trash-button overlay; titles leave space for it.
A single suggestion uses the available width.

## Narration preview boundary correction — 2026-10-31

Clip narration previews now play cached, physically trimmed audio sections. The
previous full-track player stopped on browser `timeupdate` events, which could
arrive late and let the next clip's opening word play twice. Previews end at the
file boundary even when the browser stalls. Original narration, render source
offsets and saved video edits are unchanged; no ElevenLabs regeneration is needed.
Derived private previews are reused and cleaned up when their sound is deleted.

## Current application status — 2026-10-31

[Current platform status](docs/current-platform-status.md) consolidates the studio,
ElevenLabs, editing, rental/storage and incident changes. Read it before using
older dated roadmap or deployment notes below.

Current UX includes muted 0.6-opacity placeholders, quieter project forms, sticky
creation modes, aligned visual-style/frame previews, space-friendly reference
names with saved mention handles, suggested reference categories, actionable
reference/prompt blockers, Generating project badges, and shared preview playback
speed in both video-edit tabs. Original video and separately added audio remain
available through saved edits.

Project narration is available to all authenticated users with Standard or
ElevenLabs as the project engine. Create clip plan + narration extracts speech
from the combined prompt, generates v4 audio with timestamps, checks every word
and automatically assigns sections to planned clips. Plain narration gets suitable
visuals; visual-only prompts stop with a clear missing-narration error. Listening
is optional. The clip card keeps one prompt editor, narration playback and Generate
video; only explicit spoken-word/voice changes require Update narration consent.

`GET /api/narration/catalog` exposes curated voices and availability, without
subscription balances/private voices. `GET/POST /api/narration/clips/[id]` checks
ownership and prepares changed clip narration with explicit same-origin consent.
Shared R2 credit reservations protect the owner's allowance across concurrent
users. Low/unavailable credits disable new purchases, retaining saved audio.
`ELEVENLABS_CREDIT_RESERVE` defaults to 1000; `ELEVENLABS_PUBLIC_VOICE_IDS` optionally
allows curated non-stock IDs. No database migration is needed: narrator JSON stores
engine, voice and source placement. Private voice/cloning/design/music tools remain
owner-only. The pinned skill is API version 2 (local 1.1.0).

Mobile and desktop mocked browser flows, targeted tests, real FFmpeg source-slice
export, TypeScript and production build were checked. No new paid audio/video was
generated. Existing studio lint errors remain documented in the handoff.

H3 recruitment now requires **96 GB system RAM minimum**, preserving higher
saved requirements. Docker launch retries and independent lost-heartbeat checks
are implemented; they do not guarantee that a verified host cannot fail.
**Agent-triggered generation is paused.** The latest failed Callum job released its credit and
its idle GPU was deleted while its downloaded model volume was retained.

## Published ElevenLabs skill — 2026-10-31

The source-linked `skills/elevenlabs-audio` skill is uploaded to the OpenAI project
associated with `CHATGPT_KEY` as immutable version 2 (local skill 1.1.0). Its receipt records the
verified downloaded file hashes. The upload helper updates the same skill ID and
only creates a new version for changed content. Run it with `--publish --pin-runtime`
to refresh the non-secret server pin after reviewing changes.

ElevenLabs narration delivery preparation mounts this pinned skill through the
Responses API hosted shell and requires a shell call to read it. Network access
is disabled in that preparation container and no provider credentials are passed.
Only relevant preparation invokes it; playback, account/catalogue reads, saved
asset reuse, and ordinary MiniMax/Qwen planning do not. The delivery cache includes
the skill ID/version, so a new pin cannot silently reuse an old preparation.
Optional `OPENAI_ELEVENLABS_SKILL_ID` and `OPENAI_ELEVENLABS_SKILL_VERSION` overrides
must remain a valid ID and positive integer version; the verified repo pin works
without additional deployment variables.

Production smoke checks confirmed Starter/key access, six-second music generation
and reuse, three Voice Design previews with a saved reusable ID/sample, and v4
narration with four emotion cues and every intended line once. Saved narration
reuse and mobile preview muting passed; the user's existing project/video edits
were not changed. A live OpenAI call also read the published skill successfully.

## Historical owner preview — superseded by public narration below/above

ElevenLabs is now available to the verified owner account. `ELEVENLABS_API_KEY`
is server-only and must be present in the deployment environment. Other users
cannot spend this subscription; public wallet pricing is not enabled.

- Background sounds can generate instrumental music (3–120 seconds), save it to
  the existing private audio library, and reuse it without another provider call.
- Narration projects can generate an optional, editable spoken script (up to
  5,000 characters) with a chosen ElevenLabs voice/model. The shared saved track
  is selectable in that project's video editor; set each placement's source offset,
  duration and level manually. Generation does not automatically re-time a plan.
- Private Voices supports Voice Design previews, selecting/saving one candidate,
  and consented Instant Voice Cloning from recordings up to 4 MB. Provider voice
  IDs persist in a versioned `elevenlabs:` job-state envelope. The saved ten-second
  WAV reference is compatible with the existing MiniMax voice-sample workflow.
- Adding a story narration placement deliberately mutes the clip's **entire**
  original soundtrack in both preview and export, including native music and
  ambience. Added background music remains independent. No speech separation is
  claimed; users can keep native audio by leaving ElevenLabs narration unused.
- Estimated credit usage and explicit generation consent appear before submission.
  Deterministic owner-scoped asset IDs prevent duplicate purchases for unchanged
  requests. Completed audio is immutable in R2. Uncertain provider outcomes retain
  their reservation and are never automatically resubmitted or swept; confirmed
  funding/validation rejections can be retried after correction.

No schema migration is required. Existing service-only voice writes, audio
reservation RPCs, sound-library quotas and owner RLS are retained. Generated audio
provenance is encoded in trusted destination filenames, and narration project
scope is checked again by the edit API. Fifty-three focused provider, route, playback,
export and FFmpeg checks passed, as did TypeScript, changed-file lint and build.

The older deferred plan below is historical; public rollout, automatic audio-first planning and speech-only separation remain
future work.

### Eleven v4 delivery and platform voice versions

Narration defaults to `eleven_v4`; the only alternative is `eleven_v4_turbo`.
The implementation follows the [Eleven v4 guide](https://elevenlabs.io/docs/overview/capabilities/text-to-speech/eleven-v4)
and the owner's supplied copy of that guide. Inline square-bracket audio tags
are preserved. The optional Director preparation inserts sparse emotional cues
from the story at validated word boundaries; it cannot rewrite, omit or reorder
spoken words. Users can preview the result or add cues themselves. Only Stability
and Similarity are sent as voice settings: no SSML, Style or Speed parameters.
Delivery prompts are cached privately by owner, project, script and story context;
conditional R2 writes keep a concurrent/reopened request on the same prompt.

Choosing a platform voice in the narration panel reuses its saved ElevenLabs
version. On first use, Create ElevenLabs version designs previews from the actual
stored platform description; the owner chooses one and its provider ID is saved
with the source platform ID in the private binding. This produces a similar voice,
not an exact clone. The original platform sample is preserved. Changed platform
descriptions require a new reviewed version. Public users remain excluded from
spending the subscription until wallet pricing is added.

## Precise trim playback — 2026-10-31

Edit video includes a shared Playback speed control below the preview, available
in both Trim and Sounds: 0.25×, 0.5×, 0.75× or
1× (normal). This affects preview playback only; cut times remain in original
video seconds and exports keep normal speed. Mark start/end pause playback and
capture the media element's current time directly. Added background sounds
follow preview speed, and leaving the editor restores normal playback.

## Verified volume-backed rendering and funding checks — 2026-10-31

A production two-clip narration render completed through the website using the
application-managed RTX PRO 4000 worker and the existing 80 GB local volume.
Both clips were saved and merged. The GPU instance was deleted after completion;
the populated volume remains available on its original physical machine at
approximately $2.20 per 31 days at its current rate. Native recruitment remains
suspended. This successful managed allocation supersedes the earlier native
mount experiment: volume attachment is requested atomically in `volume_info`
when renting, then verified against the provider's actual association. Vast may
start a new instance despite `target_state: stopped`; no strict pre-image startup
readback guarantee is claimed. Missing attachment blocks explicit activation and
stops an already running, unassigned worker before model downloads proceed.

An empty managed-worker balance now fails before new storage/GPU allocation.
Actual on-demand insufficient-funding responses surface a clear credit message
and follow the existing refund/cleanup path. The $5 native-serverless threshold
is only shown for that specific provider requirement.

## Prompt update actions — 2026-10-28

Clips with missing prompts, pending edits/reference changes, stale continuity or
failed updates now show a labelled Create/Update/Retry prompt action beside
Generate clip. Generation stays unavailable until the prompt is ready; updating
a prompt never starts a video render automatically. The revision-request button
also has an explicit Update prompt label. A blocked continuation links directly
to the earlier clip that needs attention. Only an active Director job shows an
updating state; idle pending edits no longer claim automatic compilation.

Mobile/desktop browser checks cover pending → updating → ready, explicit video
generation, retry, first compilation, continuity navigation and project/job
guards. Focused readiness, continuity, revision and story-prefix tests pass.
The older `studio-model.test.mjs` still cannot import its removed `validateClip`
export; that unrelated test file was not changed here.

## Clip settings borders — 2026-10-28

Restored softer borders within the clip scene/narration settings, including the
voice picker, secondary actions, change request and generation settings. Other
studio sections keep their stronger contrast; text, focus indicators and error
colours are unchanged.

## Earlier ElevenLabs audio roadmap — 2026-10-28

The owner funded the account and authorized the owner-only integration described
at the top of this README on 2026-10-31. This paragraph records the earlier plan.
The [root README audio plan](../README.md#deferred-elevenlabs-audio-plan--updated-2026-10-28)
records reusable ElevenMusic assets in Background sounds, optional story-specific
narration, provider voice-ID reuse with private/shared access boundaries, and
downloaded voice samples for MiniMax's audio references. MiniMax native audio
remains an option; no ElevenLabs generation is mandatory. A future server-only
`ELEVENLABS_API_KEY` must stay outside browser bundles and source control. There
are no new UI controls, API routes or provider calls in this documentation update.

## Theme contrast — 2026-10-27

Darkened primary/secondary olive text, primary actions and focus outlines.
Added a dedicated stronger control-border token for buttons and form fields,
strengthened general separators, and made selected navigation/tabs more distinct.
The sound editor's scrollable pane has clearer boundaries and a stronger surface
contrast. Landing-page helper text and pale card/control borders were darkened.
This preserves layout, desktop padding, disabled states and semantic error colours.

## Desktop video editor layout — 2026-10-26

Edit mode uses a two-column dialog on desktop: video on the left, Trim/Sounds and
their actions on the right. The preview fills the available height and keeps the
video's aspect ratio. Only the active tools pane scrolls. The editing dialog can
grow to 1200px; ordinary video previews keep their existing size.
The desktop editing column has 12–24px horizontal padding, with 16–28px inside
the scrollable tools pane, scaling with available space.

The split applies from 720px with a fine pointer and hover, covering desktop
windows with display scaling, or from 1024px on larger touch devices. Narrow
windows and phones retain the stacked layout. Existing playback, saving, sound
editing, error feedback and keyboard order are unchanged.

Browser verification exercised both tabs at 11 viewport/input combinations,
including a 734px desktop window, phones in portrait and landscape, and tablets.
All 33 checks passed: preview position, visible actions, fixed preview while tools
scroll, no horizontal overflow, and landscape media. The production build and
TypeScript checks passed. See the
[layout results](docs/performance/desktop-video-editor-2026-10-26.json).

## Sound preview recovery — 2026-10-26

Each sound preview now owns its pending playback attempt. Stopping a preview or
changing settings invalidates old callbacks, so a late audio unlock cannot pause
a newer preview or overwrite its error. Retrying resets a media element with a
failed load before playing, including when its signed URL has not changed.
Priming failures are surfaced instead of silently swallowed; intentional aborts
remain silent. The original video's volume and the existing gain/fade envelope
are preserved. Playback blocking and loading failures have separate safe recovery
messages rather than displaying raw browser errors or private URLs.

Editor errors are red with the existing 0.4-second shake. Repeating an error
restarts the animation; reduced-motion users see the red message without shaking.
The Remove sound icon and label use the same destructive red as the sound library.
No worker image, API, storage-signing or database changes are required.

Verification: 54 sound-related unit/API/export checks, TypeScript, focused lint,
and the production build. Eight browser checks used the actual editor with local
audio/video and mocked account APIs: repeated settings changes, late callbacks,
blocked playback, repeated errors, reduced motion, retry after a real failed media
response, red removal controls and original-volume preservation. The previous
generic error did not record the browser failure reason, so these checks do not
establish which failure occurred on the reported phone. See the
[browser results and verification limits](docs/performance/sound-preview-recovery-2026-10-26.json).

## Numbered background-sound timeline — 2026-10-26

The Sounds editor now shares a time ruler, video strip and playhead with numbered
sound tracks. Each track's number matches its sound settings card. Saved and
newly added sounds start collapsed. Drag a sound to move it, or drag its start/end
handles to trim it; arrow keys provide 0.1-second adjustments (Shift: one second).
The existing numerical timing fields remain available without dragging. Left-edge
trims update the source-audio offset, and shortened clips keep valid fade lengths.
Video preview and save/cancel controls retain the existing fixed mobile layout.

UI UX Pro Max's interaction/accessibility guidance was applied using its local
search tools. Verification covered mouse and real browser touch events, matching
numbers, collapsed defaults, save/reopen persistence, and 360/375px phones,
landscape and desktop. See [browser evidence](docs/performance/sound-timeline-2026-10-26.json).

## R2 source preference and transfer follow-up — 2026-10-25

The owner chose to retain R2. The private preparation singleton stores
`state.source = {provider: "r2", prefix: "Workers_source_model/"}`. Checks preserve
only this safe identity, including when a provider read fails; arbitrary source
credentials are never copied into persisted state or logs. Existing S3/B2
connections cannot silently replace the selected provider. Admin's checker card
shows the selected source and prefix. No schema or GPU image change is required.

With R2 selected, preflight reports `waiting_for_r2_transfer_support`, rather
than asking the owner to choose another cloud. The Rclone follow-up statted the
private source successfully outside Vast, then tried the dedicated cloud-copy
API with R2 provider, endpoint, region and session-token flags. Its accepted dry
run (copy `7262`) still failed at `rclone size` with `InvalidAccessKeyId`.
Both normal local-upload endpoints rejected the unattached volume destination.
The temporary 1 GB volume and connection were deleted; no GPU was started.

There is still no verified GPU-free R2-to-volume copy. Internal backend behavior
is not visible; endpoint/authentication handling during the source-size step
needs confirmation from Vast. A [support draft](../docs/handoffs/2026-10-25-r2-vast-cloud-copy-support.md)
is ready but has not been sent. See [safe follow-up evidence](docs/performance/vast-r2-rclone-followup-2026-10-25.json).
The checker remains read-only toward provider resources. Active workers continue
using their existing downloader; this change does not switch worker downloads
or enable paid GPU preparation.

## R2 model source and failed Vast copy trial — 2026-10-25

The requested root prefix is `Workers_source_model/`. It contains the smallest
configured video weight file, `loras/h3-realism-people-t2v-i2v-r2v.safetensors`
(131,229,656 bytes), from pinned repository revision
`039cc8579d7aa357a882d7f4111b25da4f72dccc`. Source download, R2 upload and complete
readback were verified against SHA-256
`acc529601d2da117fb81179e76c56e488a3beab1171659d305f04fa3655b787e`.
Measured download/upload/readback times were 43.3/8.0/6.8 seconds; these are not
Vast transfer times or a full-library startup benchmark.

The GPU-free copy test used a 1 GB local volume on machine `144235`, with its
small commitment reserved under the existing shared $35 lease before creation.
The volume was deliberately below the model-cache minimum, so recruitment could
not mistake it for a prepared production cache. Prefix-scoped, one-hour R2
credentials were independently validated before registering a temporary S3
connection with endpoint/session settings. Vast accepted the copy command,
but the result log reported `InvalidAccessKeyId` (HTTP 403). A native `r2`
provider request returned HTTP 400 (`Invalid provider`). This tested integration
does not provide a working GPU-free R2-to-volume copy.

Test volume `57711471` and temporary connection `46419` were deleted. Provider
inventory and the financial ledger confirmed zero remaining volumes and $0
commitment, and no GPU was started. The original R2 object is retained. Owner
Admin records `model_source_staged`, `model_transfer_test_failed` and test-volume
creation/deletion events. See [safe test evidence](docs/performance/vast-r2-transfer-test-2026-10-25.json).

## Ten-minute model-storage preflight — 2026-10-25

The existing external cron URL, `GET /api/cron/vast-standby`, is enabled with
`mode: model_storage`. Call every ten minutes without Authorization headers.
It runs `vast-model-preparation.ts`, not the preserved GPU standby supervisor.
No Next.js timer, GPU rental/wake, volume purchase, or model transfer is performed
by this preflight path. It checks owned storage, the shared $35 allowance and
Vast cloud connections, then records safe status/counts in owner Admin.

Migration `20261025184917_comfytr_vast_model_preparation_checker.sql` creates a
private singleton with a two-minute lease and a persistent ten-minute check
timestamp. Its lease is separate from active-render recovery and volume-budget
allocation. Concurrent calls return `checking`; recent calls return `recent`
without another provider census or log row. Provider uncertainty returns HTTP
503 and preserves storage and workers. Public responses contain only mode,
status, interval and a safe message; account inventories/budgets stay in Admin.

The account currently has no cloud-copy connection. R2 holds one verified test
file under `Workers_source_model/`, but the attempted Vast copy failed as recorded
above. Without a chosen source, checks report `waiting_for_cloud_connection`;
with the owner's saved R2 selection they report `waiting_for_r2_transfer_support`.
After a supported connection exists, checks report `waiting_for_model_source`
until a populated model bucket and a tested GPU-free transfer integration are
supplied. That transfer integration is not implemented by this change; the
checker must not advertise models as ready or buy empty volumes in its absence.
Vast's current S3 form exposes no custom R2 endpoint. Its Hugging Face connection
uses Storage Buckets, not Hub model repositories. Source setup is outstanding.

`VAST_MODEL_PREPARATION_MODE=disabled`, `VAST_MODEL_VOLUMES_ENABLED=false`, or the
private singleton's `enabled=false` pauses this path with HTTP 410. Neither
enabling storage checks nor setting legacy standby flags activates the old GPU
supervisor through this route. One-hour warm idle and render recovery are unchanged.

## Persistent Vast model storage — 2026-10-25

The application discovers enrolled local volumes through Vast's account-owned
volume inventory. Labels are `clipweave_h3_models_<standard|enhanced>_m<machineId>`;
the provider's machine ID must match the label. Unrelated, undersized, busy,
offline, ambiguous or wrong-profile storage never becomes a model mount.
Trial Standard volume `57688686` on machine `150941` was 80 GB at a
$10.67/30-day quote. It was created empty without renting a GPU, then deleted at
the owner's request on 2026-10-25 at 18:08 UTC while GPU funding was deferred.
Provider inventory confirmed zero remaining volumes. Recruitment was refreshed
to remove its mount and restore the normal 80 GB worker disk; its confirmed
deletion was reconciled under the budget lease and logged in owner Admin.

After hardware/price eligibility and unresolved startup-fault checks, a usable
retained model volume is the first preference, ahead of prior render proof,
verification, startup and cost comparisons. Fresh marketplace queries quote a
40 GB container only for volume-backed machines. Search hardware requirements,
hourly caps and failed-machine exclusions remain in force. The preferred machine
and `--link-volume <id> --mount-path /runpod-volume/runpod-slim/ComfyUI/models`
launch settings are updated together. Existing model provisioning already reads
this path, so a worker image rebuild is unnecessary. Model downloads skip cached
files on subsequent rentals; container image preparation and model loading remain.

While a worker exists, it retains its mount. Overflow can choose another free
volume; an attached volume is never shared. Fallback workers use normal ranked
recruitment with full model disks. Busy storage, inventory/API failures and failed-host exclusions clear the
future mount before recruitment can move to another machine; they restore the
normal container allocation. Unmanaged operator mounts preserve their original
binding. Separate model volumes survive worker cleanup and keep billing until
explicitly deleted by the owner. One-hour idle and the disabled standby route are
unchanged. This does not reserve a GPU or revive the old GPU standby supervisor.

The total persistent-volume allowance is **$35/month**, shared by Standard,
Enhanced and operator actions. All owned volumes count, including unrelated,
busy and offline volumes; unknown prices cannot authorize an allocation. Estimates
use 744 hours (a 31-day month), rounding upward to micro-dollars. The cancelled
trial volume would have cost about $11.02 over 31 days; that was a projection,
not an upfront payment. The current retained-storage commitment is $0, leaving
the full $35 allowance. GPU and temporary worker-container disks are separate.

The workflow for a real request needing another worker is:

1. Prefer a matching free volume on an eligible machine.
2. If the chosen machine has none, look up a storage quote that also leaves room
   for its 40 GB worker disk. A starting/running worker already covering demand
   does not cause another volume purchase on every poll.
3. Claim the global `comfyTR_vast_volume_budget` lease, reconcile owned storage and
   reserve remaining allowance before sending the provider creation request.
4. Create and mount the volume only when the projected total stays at or below
   $35. If storage is unsupported, unpriced or over budget, continue rendering
   with the normal instance-local model disk.
5. Download missing models, render and retain the volume after instance cleanup.

An unfunded stopped endpoint cannot trigger automatic storage purchases. Cron,
standby and inspection never create volumes. Standard and Enhanced share the
same lease, including operator CLI actions. Interrupted requests retain their
durable reservation; confirmed provider identity reconciles it without counting
the same volume twice or repeating an ambiguous create. Missing known contracts
keep their last recorded allowance until explicitly reconciled. Admin shows the
budget separately from sampled worker costs.

From `frontend/`, with the existing server environment configured, preview an
operator enrollment through the same coordinator:

```sh
node --conditions=react-server scripts/provision-vast-model-volume.mjs \
  --machine 150941 --profile standard --receipt /workspace/vast-model-volume-enrollment-150941.json
```

Add `--apply` to execute enrollment within the shared allowance. The receipt
option now saves a local report; database reservations provide concurrency and
crash protection for every caller. The CLI never activates an endpoint or rents
a GPU. Standard volumes require 80 GB and Enhanced 120 GB.
`VAST_MODEL_VOLUMES_ENABLED=false` disables attachment and allocation on future preference
refreshes; it does not delete storage or stop its charges. Manage retained volumes
on Vast's Storage page. Creation and recruitment evidence appears in owner Admin.

Since 2026-10-29, new GPU workers require separate Vast model volumes within the
shared $35/31-day allowance. Actual unmet render demand reuses a free compatible
volume or creates one on an eligible host before GPU activation. Unsupported or
over-budget storage tries another eligible host, then waits with a storage error
instead of silently downloading onto an instance-local model disk. Runtime and
models use the model-volume root. Idle cleanup deletes the worker container while
preserving its independent volume, visible on Vast's Storage page. Previously
enrolled legacy instance disks remain protected during migration and are still
counted; new stopped-disk caches are not enrolled. Other stopped account disks
count too. Unknown pricing/inventory never authorizes new spending or deletion of
a protected legacy disk. The deliberate operator override
`VAST_REQUIRE_MODEL_VOLUME=false` restores legacy recruitment for diagnostics;
the default and production policy require volumes. Disabling model-volume
allocation while retaining the default requirement makes new workers wait.

Storage cost is a top recruitment factor. After avoiding unresolved host faults
and preferring reusable model volumes, the selector compares actual 31-day model
volume quotes before completed-render proof, verification, startup speed and GPU
hourly cost. Quotes cover the required Standard/Enhanced volume size and eligible
hosts; the temporary container quote is reported separately. Unknown storage
pricing cannot be treated as free. Final enrollment still checks the shared budget
and provider price under its lease. Read-only quote discovery rents nothing.

Narration readiness also requires compiled spoken lines. A selected voice and
written captions alone cannot mark a clip ready. Invalid Narration plans/revisions
are rejected before saving, and the same check blocks individual/full-story render
submission. Error text identifies missing compiled narration and provides an edit
action. No on-screen character dialogue may coexist with an explicitly assigned
off-screen narrator; compilation preserves intended speech and caption wording.

These are local persistent volumes, not S3 endpoints. Vast documents standalone
volume-to-cloud and volume-to-volume transfers through `vastai copy V.<id>:/path`
while the host is reachable; mounting for rendering still requires an instance
on that same machine. Direct volume-to-local copy is not supported. Runpod's
network-volume S3 API is a different access mechanism. See
[Vast volume transfers](https://docs.vast.ai/guides/instances/storage/volumes) and
[Runpod's S3 API](https://docs.runpod.io/storage/s3-api). The trial volume was
deleted before any standalone transfer, GPU mount or model population was tested.

The real enrollment API created one matching volume and replay reused it. The
shared ledger was initialized from that volume, and a live two-client lease check
admitted exactly one winner. Regression coverage includes concurrent profiles,
cap boundaries, uncertain provider writes, delayed visibility, preview versus real
demand, budget fallback, startup protection and mount placement. GPU mount/model-download
validation still requires a funded render. The broader test run also reproduced the pre-existing
waitlist-discount fixture mismatch (50 expected versus 40 configured) on the
unchanged parent commit; pricing code was not modified.

## Vast host ranking — 2026-10-25

New rentals use a server-side ranking over eligible offers: an unresolved
startup failure lowers priority regardless of age; after retained-volume preference,
machines with completed video
deliveries from any time rank ahead of untested machines. There are no seven-day
or thirty-day preference tiers. Only a later completed render resolves a recorded
startup fault; it does not expire after 24 hours. Proof belongs to the exact
machine and fidelity, not every machine owned by the same provider.
Usable retained model storage comes first, then render proof, data-center/verification status and measured
fresh-start medians for proven machines, whole-percentage reliability bands and
cost. Successful wakes and wake medians stay separate from fresh model preparation.

Fresh startup measurements use the selected instance's provider allocation time
through authenticated handoff and become ranking evidence only after the video
completes. Wake measurements use that exact instance's demand-resume cycle.
Repeated clips on one instance do not multiply its startup samples. Old
queue-inclusive `cold_boot_ms`, warm-worker rental age and missing times cannot
become a zero-second startup score. No latency guarantee is implied.

The cost comparison estimates one running hour (`dph_total`, already including
allocated storage) plus the selected profile's fresh model-download charge.
Monthly storage quotes are retained separately; the estimate is not an invoice.
Existing price caps, hardware/search filters and failed-machine exclusions remain
unchanged. Enhanced keeps its verified-first search when no eligible retained
volume is available. Existing workers are retained;
Standard overflow uses a ranked shortlist. History reads paginate all retained
completed jobs and relevant events per one-minute recruitment refresh, with page
sizes of 200 jobs and 500 events rather than total-history caps. Valid old startup
and wake measurements remain usable. An incomplete history scan or outage falls
back to offer verification/reliability/cost ranking instead of ranking partial
evidence as a complete lifetime record.

Changed recruitment preferences produce a safe `recruitment_ranked` event in owner
Admin, with the selected machine, proof counts, startup medians/sample counts and
cost estimates. No public operational UI, schema migration, new environment setting
or worker image is required. The standby checker stays disabled and the one-hour
idle policy is unchanged. This does not create or retain a four-worker pool.

## Vast on-demand mode — 2026-10-25

The old GPU standby checker is disabled, with its implementation preserved.
The cron URL now runs storage preflight as described above, without idle GPU
recruitment or preparation. The legacy `VAST_STANDBY_ENABLED=true` cannot
restart it; an explicit `VAST_STANDBY_MODE=enabled` opt-in would also be required.
Vast video workers now stay warm for **one hour after the last render**, then
release capacity; `cold_workers: 0` and `min_load: 0` retain no proactive spare.
The old `VAST_WARM_MINUTES` override is superseded by the one-hour application
policy. Cleanup cannot shorten that warm window. Render recovery, execution and
startup deadlines remain unchanged. Queued users see an allocation/preparation
explanation when no worker is ready; the UI does not falsely label a request as
the first render of a calendar day. No continuous Next.js timer is introduced.

## Media loading — 2026-10-24

Project covers and clip stills show a skeleton while their images load. Video
previews show a skeleton poster until the first decoded frame arrives, including
the pinned editor preview. Existing dimensions and native playback controls are
preserved; missing images retain their placeholder, failed loads stop animating,
and reduced-motion preferences disable the shimmer.

## Project completion badge — 2026-10-24

Completed projects display a solid green **Finished** badge with white text so
the status stands out over the project cover.

## Background sounds — 2026-10-24

`/studio/background-sounds` appears immediately below Voices. Each account can
upload, preview, search, rename and delete its own reusable sounds. Supported
inputs are MP3, WAV, M4A/AAC, OGG, FLAC and WebM (or an MP4 audio track), up to
25 MiB and ten minutes. The library allows 100 sounds, with at most five pending
uploads. Files transfer in 3 MiB authenticated same-origin parts, avoiding both
Vercel's request-size limit and private R2's browser CORS restriction. Completion
decodes the full bounded input and writes a separate immutable stereo AAC asset.
Unfinished uploads expire after one hour and are collected on the next upload.

The generated clip's **Edit video → Sounds** tab places up to twenty
sounds on the final edited timeline. Each placement stores start, source offset,
duration, volume (0–100%), fade-in and fade-out. The same sound can appear more
than once, and placements can overlap. Web Audio GainNodes apply the same linear
fade envelope used by FFmpeg; playback pauses during seeking, buffering and when
the tab is hidden. The video element's volume is not changed. A loud sum can clip;
users should lower added sounds when dialogue becomes hard to hear.

The editor uses the approved tabbed layout on mobile and desktop: **Trim** holds
video cuts, and **Sounds** combines sound placement, volume and fades. Sound cards
collapse to their names, timing and volume; expand a card for volume/fade controls
and **Timing & audio section** for its video start, audio offset and duration.
During editing, a compact preview stays visible above slimmer tabs while only the
active controls panel scrolls. That panel has a pale sage background, a border and
a distinct scrollbar to separate it from the fixed modal areas. The video fits
the available height without changing its aspect ratio. Phone layouts use a
shorter preview and one row of Preview/Save actions plus labelled Cancel/Reset
icons, retaining 44-pixel touch targets. The layout responds to keyboard height;
the same compact action row also applies to very short landscape screens.
Switching tabs retains unsaved changes. Shared preview/save actions apply both
sets of edits; an invalid sound opens the Sounds tab and its card for correction.

Saving always processes the untouched original plus its cut plan and sound
placements. It writes a separate R2 video and atomically commits the source and
edit revision. Browser roles cannot write the sound/edit tables or call mutation
RPCs. A sound referenced by a saved edit cannot be deleted; remove those placements
and save first. Library previews use one-hour HMAC capabilities scoped to the
sound and owner, with same-origin streamed GET/HEAD and range support. Library responses return preview capabilities instead of raw R2 paths. Storage
credentials and provider diagnostics stay on the server.

Saved settings reload with the project. Individual downloads and full-story
exports use the saved mixed video; sound-only edits change export fingerprints.
Reset restores the original. Continued generation still uses original motion and
audio. Transcription/subtitles, audio separation, generated sound libraries and
editing an entire merged film are outside this change. No worker image changes
or GPU render calls are needed.

The standalone design exploration at `/previews/mobile-video-editor.html` is
retained for comparison. The production editor follows the chosen Trim/Sounds
layout described above.

## Cold Vast standby and replacement — 2026-10-24

**Preserved implementation, currently disabled by the on-demand policy above.**

The ten-minute standby check reads instance status, exact physical GPU marketplace
availability and current provider prices. An existing sleeping worker stays asleep:
ordinary checks do not resume it or change endpoint capacity. `rented` is relative
to the caller and is never interpreted as another customer's occupancy. Missing
or ambiguous offers are unknown; availability is a snapshot, not a reservation or
a guarantee that the retained contract will resume.

Vast's Instances UI derives its Scheduling label and generic GPU-in-use tooltip
from instance state/runtime fields returned by the read-only instance API. That
warning can be reproduced without waking the worker, but it is not an independent
occupancy measurement. It is not newly added as an application deletion signal;
the passive monitor continues using confirmed exact-GPU marketplace evidence.

On a multi-GPU host, the monitor can infer the exact GPU from your own rental
overlap when a complete account listing proves there is only one owned single-GPU
contract on that machine. It checks ownership before and after separate available
and unavailable offer searches, then revalidates inferred identity each time.
`rented: true` is used only for that ownership mapping; `rentable` supplies the
marketplace availability signal. A second account is unnecessary. Conflicting,
missing or incomplete evidence remains unknown, without waking or deleting the
cached worker. This handles the current two-GPU host while preserving the cold
worker policy; it does not reserve capacity or prove another customer's usage.

One clear unavailable observation of the exact GPU can trigger confirmation and
proactive replacement within the same ten-minute check. The supervisor rechecks
exact availability immediately before deletion, persists the maintenance
replacement charge and intent, excludes the old host, and individually confirms
the old contract is gone before recruiting. A confirmed replacement downloads its
image/models within a new bounded preparation window, sleeps after authenticated
idle readiness, and becomes the worker monitored by later ten-minute checks.
Unknown, missing or conflicting confirmation evidence preserves
the cached worker. A newly available GPU cancels a pending removal. Availability
can change between checks or before a render resumes the retained contract.

Replacement allowance is reserved with a durable receipt. A cancellation or
failed check before any DELETE may have been sent returns that exact allowance
once; it cannot refund another day's or hourly window's replacements. Accepted
or uncertain DELETE requests retain their reservation across retries and crashes.
Missing list rows require individual confirmation before a reservation is committed
or new capacity is recruited. Render-demand cancellation follows the same rules.
Marketplace ownership is checked on discovery and again near deletion; repeated
lease/admission callbacks no longer repeat the full provider census.

One Standard worker's image and models remain on its billable local disk
(`cold_workers: 1`, `min_load: 0`), within the existing worker ceiling. Enhanced
remains demand-driven. Empty confirmed capacity can recruit an initial standby.
Preparation has a durable 90-minute deadline and at most three stopped-download
resume attempts. Empty failed preparation waits one hour before a new window,
with at most three recruitment windows per UTC day. Preparation never sets a permanent active-worker floor: its
provider inactivity window is at most 90 minutes. This is not a hard billing cap;
provider state transitions, startup behavior and scheduler delays can add time.
The supervisor explicitly sleeps an authenticated ready, idle worker as soon as
it observes readiness and no active render. Accepted stop is recorded separately
from provider-confirmed stopped state. Busy or uncertain running workers remain
protected. Set `VAST_STANDBY_ENABLED=false` to disable the retained Standard spare.

Cached files are inspected with Vast's constrained `ls -lR` command while stopped,
at most daily after a successful inventory and again after image/model changes.
This is a file-presence/size observation, not checksum, CUDA or render validation.
Availability, cached files and last authenticated runtime readiness are separate
Admin observations. Failed inspection does not wake or delete the worker.
An existing sleeping cache is preserved through unknown marketplace results;
confirmed exact-GPU unavailability follows the proactive replacement policy above.
Actual render demand verifies runtime readiness. Its wake deadline is three
minutes from the original first request, with at most three requests spaced at
least 60 seconds apart. Two fresh stopped observations can qualify replacement
after that deadline even if every wake API call failed; neither API rejection nor
late acceptance starts a new retry clock. API lookup failures and uncertain
provider state do not prove a worker is stopped. A deadline is replacement
eligibility, not a promise that fresh image/model preparation finishes then.

All application replacement paths share the startup lease. Only idle scheduled
standby/startup checks retain the two-per-hour and two-per-UTC-day allowance.
Real-render wake and startup replacement use `state.demandReplacementBudget`
with `scope: "demand"` as an audit ledger, without an hourly or daily allowance
limit. Cached exhaustion from older deployments is ignored for active demand.
Existing worker ceilings, recruitment price caps, retry spacing and original
60-minute queue / 90-minute allocated-startup deadlines still apply. Active
renders are never failed merely because a replacement allowance was exhausted.

Both ledgers use durable reservation receipts. Fresh list and individual-instance
checks must agree on stopped identity before removal; active, conflicting or
uncertain states veto deletion. Lease/admission checks also protect in-flight
dispatchers, assigned renders and running jobs whose worker identity is unknown.
The failed host is excluded, deletion intent is persisted before DELETE, and the
old contract must be individually confirmed gone before fresh recruitment.
DELETE acceptance alone is logged as a removal request. Crash recovery reuses the
same charged intent; cancelled, unattempted removals return only their own receipt.
Replacement attempts and pending preflight work retain 60-second retry markers
across dispatcher invocations. Authenticated routing carries the selected worker
separately from the signed grant into saved assignment metadata, so a later
optional telemetry lookup cannot erase that known identity after a rate limit.
Exhausted budgets are logged in Admin. Failed preparation remains explicitly
incomplete rather than being called ready; ordinary checks do not repeatedly wake
an expired preparation attempt.
Vast's native worker manager can independently destroy and replace a worker after
a lifecycle error. These provider actions appear in Operational history when
confirmed; the application replacement budget does not cap native recoveries.

Every billable mutation is preceded by a durable intent/budget write. The shared
maintenance lease and fresh render/worker checks protect submitting, queued and
running jobs from sleep/deletion. No continuous Next.js timer, synthetic render,
worker image rebuild, schema migration, new environment variable, RunPod fallback
or new provider integration is required. The existing ten-minute external cron
and its no-Authorization-header configuration are unchanged.
There is no recurring full GPU wake audit; the next actual render validates the
sleeping worker's application readiness.

Admin → Operational history (`/admin/operations`) contains the process log,
replacement/check/retry counts, observed preparation and resume timings, exact GPU
availability, cached inventory and current provider GPU/storage prices. The data
endpoint `GET /api/admin/vast-standby?days=30` requires the signed-in owner's
Supabase access token. Supported periods are 1, 7, 30 and 90 days, with paginated
logs. No operational history is exposed through a public dashboard.

Standby cost is a sampled estimate over observed idle intervals. Current provider
instance prices include stopped storage when available; the optional
`VAST_STANDBY_STORAGE_USD_PER_GB_MONTH` is a fallback only. Transitions, rendering
and gaps over 20 minutes are not attributed to standby. Provider actual charge
reports are reconciled hourly for the current and previous UTC days, with latest
per-worker/day snapshots replacing older ones. These gross worker charges include
rendering and bandwidth and are displayed separately from standby estimates.
Rounded, delayed or incomplete provider reports are labelled; no historical
startup timings or final invoices are invented.
Failed checks record the operation, failure category, provider HTTP status, method,
safe endpoint path and retry delay when available. Credentials, URL queries,
response bodies and arbitrary exception messages are excluded from these fields.

External cron configuration (GET, UTC, no Authorization header):

| URL | Schedule | Purpose |
| --- | --- | --- |
| `https://www.clipweave.xyz/api/cron/vast-standby` | Disabled | HTTP 410; no standby work. Its old external schedule may be paused. |
| `https://www.clipweave.xyz/api/cron/vast-cleanup` | `5,15,25,35,45,55 * * * *` | Render recovery, startup watchdog and excess/voice cleanup |
| `https://www.clipweave.xyz/api/cron/video-cleanup` | `0 * * * *` | Old video/export cleanup |

Use cronjob.com with a 300-second request timeout where supported. These routes
have no Authorization-header requirement by the owner's request. Admin and
private worker HTTPS authentication remain enforced. Next.js has no cron timer;
short bounded retries inside an HTTP invocation are not a scheduler.

The legacy Supabase `clipweave-vast-cleanup` fallback remains active for coverage,
now offset to `2-59/5 * * * *` (minutes 2, 7, 12, …, 57). It no longer deliberately
collides with minute 0/10/20 standby calls. The shared lease still serializes
requests that overlap or arrive late; skipped checks appear in Admin. Disable the
fallback only after external cleanup coverage is verified. This repository cannot
configure the owner's cronjob.com account. GitHub cleanup is manual-only.

Apply `supabase/migrations/20261024041835_comfytr_vast_standby_events.sql` before
deployment. Existing server-only event storage and worker authentication are used;
no new schema or worker image is needed for this policy.

Prior passive-policy validation: 126 selected Vast regression tests, TypeScript, changed-file ESLint and the
production build passed. The regression selection covers exact-GPU evidence, crash recovery,
deletion confirmation, maintenance replacement budgets, host exclusions, preparation and
authenticated ready-to-sleep behavior. The unrelated historical waitlist-pricing
assertion (40 versus 50) is excluded. Live read-only checks verified exact GPU
availability, all seven expected model sizes, current pricing and actual charges
while the worker remained stopped. A new paid render was not used as validation.

Rollout note: the old scheduled supervisor ran at 06:00 UTC before the passive
release became live, removed cached worker 57464837 and initiated replacement
57474287. The replacement was downloading at cutover. Its active floor was
confirmed zero and its initial preparation inactivity window set to 90 minutes.
This historical replacement is logged in Admin and is not a passive-policy
deletion. New observations retain the latest durable standby/demand preparation
start even if first observed after expiry, so the deadline can still be enforced.

> Repository layout updated 2026-10-11: this service is part of the single `DDstar1/Comfy__Video_Creator` repository. See the root README for the authoritative layout and build paths. Older separate-repository instructions below are historical.

# ClipWeave Next.js application

## Continuous background under narration — 2026-10-23

Director instructions now explicitly keep a softly audible background bed under
speech and pauses, with a stable lower level beneath the narrator. Readable briefs
and H3 soundscape sections describe the overlapping mix and continuity across clips.
Requested/established music retains its instrumental character, tempo and level;
each clip avoids restarting or fading that bed, while explicit silence/no-music
requests take precedence. This updates future planning/recompilation instructions,
not existing video files. Generative audio may still vary between separately
rendered clips; an exact shared waveform would require a separate continuous mix.

## Narration pacing — 2026-10-23

New narration plans now group adjacent short sentences into beats targeting 22–27
spoken words per ten seconds, with prompt/brief guidance for a prompt start, steady
conversational delivery and brief punctuation pauses. The word target never authorizes
filler, repetition, new facts or changes to a supplied script. Existing clip revisions
retain their duration, boundaries and exact quoted speech unless explicitly rewritten.
The server sends this policy on every narration request independently of the pinned
hosted skill version; the bundled skill documents it for future uploads. Existing
videos are unchanged. Recompiling can improve delivery guidance, but only new plans
regroup sentences; generated audio can still contain pauses.

**Scope decision:** audio-first/TTS-driven planning is deferred at the creator's
request; it was investigated but not implemented. MiniMax still generates audio
and video together. The new pacing instructions apply only when
`project.kind === "narration"`; normal story/book-scene dialogue is unchanged.
Provider-request tests verify narration receives the new budget and delivery
instructions while non-narration requests do not receive the narration policy.
TypeScript and 17 focused director/provider/narration checks passed.

## Latest narration/reference and GPU handoff — 2026-10-23

Local follow-up at 12:14 UTC: the documented narration job is assigned and sampling
(step 7/8), then completed at 12:15:56 UTC without error. Content quality is not yet reviewed. Startup progress now retains
an explicit handoff state after readiness and across same-instance log gaps;
safe connection retry/configuration/busy messages replace misleading preparation.
The application fix requires deployment; the active worker was not restarted.

Read the [full handoff](../docs/handoffs/2026-10-23-narration-references-vast.md) before changing the render path. Narration uses Scene brief plus independent narrator controls below it; Motion Repair is excluded. References now have backend-generated stable underscore slugs, with friendly-name autocomplete previews and legacy-name compatibility. Vast endpoints auto-resume and capacity follows actual submitted jobs without a cold spare. **Production video handoff is still unresolved.** Safe per-job diagnostics now distinguish failed health/auth checks from ordinary waiting. Default sampling is eight-step Turbo; the older blanket 20-step notes below are historical. Queued workers now receive a bounded two-hour idle window; normal post-render idle sleep is restored after assignment when the pool has no other queued jobs. This removes a policy conflict but does not prove the previous termination cause.

## Shared queue deadline — 2026-10-12

Vast hand-off dispatch and render-status polling now share the same 60-minute queue deadline. Previously the background dispatcher still failed jobs at 30 minutes while polling allowed 60, which could reject a slow cold start despite a healthy worker downloading models. Capacity recovery remains a single attempt after five minutes and never resets the deadline. Expired jobs use the existing settlement/refund path. This application-only change requires no worker restart.

## Validation across cuts — 2026-10-12

The deployed database validation guard now follows continuous-take boundaries. A clip that starts a new cut can validate independently of earlier takes; a continuation requires all preceding clips in its own take to be validated. Missing videos, stale continuity, pending edits and director-job edit locks still block validation. The migration and rollback-only SQL regression tests cover independent cuts, intermediate dependencies and readiness checks. This database fix requires no worker restart or image rebuild. It does not automatically recover previously failed deliveries or start renders.

## Current render and worker settings — 2026-10-11

- Standard and Enhanced application workflows use **20 sampling steps**. The server upgrades the previous 22-step setting from older open browser pages to 20 before validation; other invalid settings remain rejected.
- Progress percentages measure the current sampling steps, model file, or Docker layer. Starting, loading, decoding and saving remain indeterminate when no measurement is available. Sampling estimates exclude decoding and delivery; stale transfer percentages are hidden.
- Standard group `48221` allocates **80 GB** for new rentals and caps `dph_total` at **$0.45/hour**, with at least **32 GB system RAM**. Enhanced group `50229` retains **150 GB**, **$0.80/hour**, and **96 GB system RAM**. Existing hardware/reliability restrictions apply; storage and transfer charges may be additional.
- Idle sleep is now **60 minutes** (superseding the earlier 15-minute policy). Application cleanup defaults to deletion after **60 total idle minutes**, subject to the deployed `VAST_COLD_WORKER_IDLE_MINUTES` override. An existing 100 GB rental is not resized by the 80 GB setting.
- Video completion retries temporary DNS/connection failures, timeouts, HTTP 408/429 and 5xx responses up to eight attempts with bounded backoff. It reuses the uploaded video and signed payload; permanent errors fail immediately. TLS verification remains enabled.
- Both video pools are pinned to `ghcr.io/ddstar1/comfyui_minimax_h3_extender:vast-362c6fd@sha256:04123c57072a048dda21c769b5f431365caad6d99cd6d61c4f81ccbe1ba12242`, built from merged main commit `362c6fd`. Standard template: `761395` / `07a3559465569bfe061d771007b6c02e`; Enhanced template: `761396` / `df62bfd6fe7d0e9e8d545842152873c4`.
- Updating a worker image replaces its container and restarts startup. The observed rollout required fresh model downloads; budget for this delay and confirm no assigned render is running before restarting a worker. Provider “running” state alone does not establish application readiness.

Application changes were pushed to main through `59af0c4`, and Vercel reported successful deployment. The published image's source revision and the Standard worker's new image were verified. A later [completed Standard continuation benchmark](docs/performance/kai-vram-benchmark-2026-10-12.md) verified delivery, an observed render VRAM peak of 16.74 GB, and 62 GB used on an 80 GB worker disk; the documented telemetry limits still apply. Older incident and rollout sections below are historical.

## Render reliability repair — 2026-10-10

Production rollout is complete: application commit `acf8e95` is Ready on www.clipweave.xyz; GitHub worker build 38091425781 succeeded for `vast-5548469`, digest `sha256:2cd2d3550ed8a389aba8785701ed410531aba1d5a7c9755b9745665a9ad00d12`. Standard group 48221 uses template `684bc8a1c67c5a5b41531dbd0c030344`; Enhanced group 50229 uses `2cc6dc883409ba558bf43c754ca9b3a2`. Caps remain $0.30/hour and $0.80/hour. Rollout found zero active renders and zero existing workers. See `docs/performance/vast-liveness-rollout-2026-10-10.json`. Frontend reliability/workflow tests, TypeScript and focused lint passed; Python ran 16 tests with two optional local dependency/media skips, and the published image build passed. Production rejects an invalid heartbeat token. The SQL race test was rolled back. Paid long-render validation remains outstanding.


The iPhone/Safari horizontal-chain fix is confirmed working by the owner and is retained unchanged. The historical failure investigation below remains useful evidence; the old GPU is now absent, so its state at the two failure timestamps cannot be reconstructed.

The application now uses individual-instance confirmation instead of treating absence from an account listing as a crash. Confirmed stopped state requires two minutes of confirmation and no recent progress/heartbeat. Authenticated worker health can identify the active job and veto a stop classification. Provider failures and missing records are ambiguous. A locked conditional failure RPC checks the latest progress update and heartbeat before using the existing exactly-once refund transaction. Failure evidence records the reason, instance, observation time, stop confirmation, last progress/heartbeat and stage. Terminal or freshly updated jobs cannot be failed by stale polls.

Workers report liveness every 30 seconds independently of real stage/step progress, with best-effort retry on subsequent iterations. Heartbeats never advance the progress bar. Quiet-stage limits are 15 minutes starting, 25 loading, 10 sampling, 20 finishing and 15 saving; a frozen stage can fail even with heartbeats. An assigned render has a 90-minute absolute deadline. Reasons distinguish confirmed worker stop, missing activity, frozen stage and absolute deadline. Waiting-for-capacity policy is unchanged. Direct capacity sessions last two hours and are closed after rendering; delivery tokens last two hours and upload URLs six hours. These changes preserve the user's 15-minute idle sleep/30-minute idle destruction policy.

Migration `20261010221811_comfyTR_render_liveness.sql` adds `heartbeat_at` and the restricted conditional failure RPC. It was applied to production and exercised inside a rolled-back transaction for stale progress, heartbeat races and repeated settlement; no user data changes from that test remain. Worker heartbeats and the longer capacity session require the new image; the application alone cannot change existing containers. A paid render beyond 30 minutes has not been run as validation.


## Follow-up evidence — live step updates before failure (2026-10-10)

**Documentation only; runtime failure remains unresolved.** Read this together
with the premature-render-failure handoff below. The owner reported another
failure about 17 minutes into generation while the frontend step counter was
advancing. A read-only production Supabase query confirmed:

| Job | Assigned (UTC) | Last recorded progress (UTC) | Marked failed (UTC) |
| --- | --- | --- | --- |
| `948a3a99-1c3e-43e9-9100-df9ce8a08a8c` | 15:04:56.910 | Step 19/22, 15:20:14.394 | 15:21:35.264579 |
| `cf2faf13-db4f-440f-9fb2-b316268dc8db` | 14:46:42.777 | Step 19/22, 15:02:05.916 | 15:03:20.183023 |

Both used instance **55229174**, machine **147773**, RTX PRO 4000,
Thailand, with provider IDs `vast:direct:<job UUID>`. Latest job submission
was 15:03:58.276083 UTC. Nigeria time is UTC+1: latest progress at 16:20:14
and failure at 16:21:35. The last recorded progress preceded failure by only
about **81 seconds** (the preceding attempt by about **74 seconds**).

These records contradict the earlier hypothesis of ten minutes without
progress for these attempts. The progress callback in
`src/app/api/renders/progress/route.ts` writes both `progress.updated_at`
and job `updated_at` when a new sampling step is accepted. Both jobs retained
the generic GPU-stopped message. The job's final `updated_at` is the failure
timestamp, not its last pre-failure liveness timestamp.

### Priority investigation for the next agent

- Trace `failStalledVastJob` and `assignedVastWorkerStopped`. The latter
  returns true if the assigned instance is absent from a successful account
  instance-list response, or its actual status is exited/stopped/destroyed.
  That branch can fail a job immediately, regardless of fresh progress.
- Correlate Vast instance/container logs and provider state around
  15:21:35 UTC and 15:03:20 UTC. Determine whether the instance really stopped,
  temporarily disappeared from the listing, or was incorrectly classified.
  Provider state at those failure times was not captured in this investigation;
  an actual GPU crash or a false stop detection is not yet proven.
- Check local capacity-session creation/closure and load tracking in the
  authenticated direct worker path against Vast's idle sleep policy. A worker
  remaining usable on retry does not establish its state at failure. Do not
  diagnose session expiry solely from total elapsed time.
- Check stale status/cleanup snapshots and concurrent progress callbacks:
  the failure RPC locks the row but does not revalidate the caller's stale
  timeout/state evidence against fresh progress before failing an active job.
  Add an atomic conditional transition and persist the specific failure
  reason, observed provider state, observation time and last progress time.
- Confirm a stopped/missing observation using an individual-instance lookup
  and authenticated job-aware health where available; transient or ambiguous
  state should remain unknown. Define bounded confirmation/grace and genuine
  crash handling rather than masking failures by increasing all timeouts.
- Retain the heartbeat, stage-aware deadlines, delivery-expiry alignment,
  exactly-once settlement and late-callback suggestions below. Heartbeats
  alone will not fix an immediate erroneous stopped-worker classification.
- Regressions must cover fresh progress plus transient missing-instance
  responses, genuine stopped workers, progress racing stale failure checks,
  and capacity sessions keeping a long direct render active.

### Secure access for investigation

The existing application uses server-side `VASTAI_API_KEY`. The next agent
should use an authorized secure environment/secrets mechanism to query Vast.
Do not paste keys into chat, commit them to READMEs, print their values in
logs, or put them in browser-exposed variables. This session could read
Supabase job records and repository code, but could not access the Vercel
environment value or Vast worker logs. No credential value is recorded here.


## Agent handoff — premature Vast render failures (2026-10-10)

**Open issue; documentation only, not fixed.** The owner reports frequent
full-story/clip failures saying: "The GPU stopped responding before your video
finished. Your reserved credit has been released. Please try again." The worker
was usable when generation was started again. This suggests a possible false
timeout, but does not prove that the previous render was still progressing or
that the 30-minute session limit caused the failure.

Verified code at this handoff:
- Application `src/lib/server/vast-dispatch.ts`: `VAST_STALL_MS` is 10 minutes.
  `failStalledVastJob` can fail an assigned queued/running job when its
  `updated_at` is stale even if Vast does not confirm the worker stopped.
  It also fails a job if the assigned instance is confirmed stopped.
- Worker `vast_handler.py`: the direct request path creates a Vast session
  with `payload: {"lifetime": 1800}` (30 minutes). Check the provider's actual
  expiry behavior before treating this as a proven render termination limit.
- Worker `vastai_comfyui_handler.py`: progress reporting follows ComfyUI stage/step
  events. Long loading, decoding or upload stages and failed callback delivery
  can leave the application without fresh progress.
- ClipWeave now samples at 22 steps with `res_multistep` / `beta`, directly
  from the pruned INT8 (Standard) or BF16 (Enhanced) model, without a Turbo
  LoRA in the application-generated workflow. Longer sampling increases the
  need to check duration limits; total runtime alone should not trip the
  silence detector when progress continues arriving.

### Investigation before changing failure policy

Inspect recent failed jobs: assignment time, last progress stage/step and time,
failure time, worker instance ID/state, worker traceback, callback errors and
Vast session lifetime. Correlate these to distinguish a confirmed stopped
worker, 10-minute callback silence, session expiry, OOM or another real error.
Do not assume a healthy worker after retry establishes what happened before.
Check deployed worker digest and application deployment against repository code.

### Suggested implementation

1. Send authenticated job heartbeats every 30–60 seconds during loading,
   sampling, decoding, cache sync and upload, independently of step events.
   Add callback retry/backoff and log delivery failures without blocking rendering.
2. Store heartbeat time separately from actual stage/step progress. A heartbeat
   proves process liveness, not forward progress; retain a stage-aware stall
   policy and an absolute maximum render deadline to catch hung renders.
3. Before failing a silent job, check the assigned worker and, where available,
   the specific job/session state. A running instance alone is insufficient.
   Treat provider lookup failures as unknown, not confirmation of a crash.
4. Set session lifetime comfortably above measured worst-case render duration
   plus loading/decoding/upload time; consider renewal if the provider supports
   it. Align callback token/upload URL expiry and other delivery/request limits.
   Avoid an unlimited timeout or simply raising every threshold.
5. Persist distinct failure reasons and the last real stage: worker stopped,
   heartbeat lost, stage stalled, session expired or explicit worker error.
   Replace the generic GPU-stopped message when there is no evidence of a stop.
6. Preserve one active render per project and exactly-once settlement. Handle
   late success callbacks after a timeout/refund safely; never charge twice,
   publish over newer clips, or automatically resubmit work still running.
   Verify cleanup cannot park/destroy an instance still doing live work.

### Acceptance checks

- A render lasting beyond 30 minutes can complete with valid session/delivery
  credentials; quiet loading/decoding/upload stages do not falsely fail.
- A crashed/stopped worker still fails and releases reserved credit.
- A live but frozen process eventually fails under the stage/deadline policy.
- Callback outages/recovery, late completion and overlapping cleanup/status
  polls do not double-refund, double-charge or submit duplicate GPU work.
- Test heartbeat and timeout policy locally/mocked first. Coordinate worker
  image publication/template rollout with the application change; pushing the
  frontend alone does not update already-deployed worker containers.

## Stopped GPU recovery — 2026-10-09

Queued Vast renders attempt capacity recovery once after five minutes: resume one
rentable stopped worker belonging to the selected profile, or refresh that
endpoint's capacity request within its configured worker limit. Workers already
running or intended to run are left alone; no manual replacement is rented.
The recovery attempt is recorded before the provider mutation. If no worker
accepts the job within 30 minutes, the existing atomic failure/refund function
releases its reservation. Queue retries cannot reset that deadline. The UI says
"Waiting for a GPU" until the worker reports its actual progress.

Policy and mocked-provider tests cover the deadline, one-time recovery, pool
isolation and worker limits. This cannot guarantee marketplace capacity; the
stopped worker may no longer have GPU access. Changes are local and unpushed.

## Natural motion in Director prompts — 2026-10-09

Director planning and recompilation now scale prompt detail to the scene rather
than imposing minimum word counts or exhaustive micro-choreography. Identity,
wardrobe, important props, dialogue and opening continuity remain precise;
natural gestures, expression, timing and camera execution have creative latitude.
Figurative stillness becomes restrained performance with subtle movement;
explicit freeze-frames and user choreography remain respected. Clips without
assigned dialogue specify no speech, and prior lines are not replayed from context.
Official H3 sections and reference labels remain required. Existing prompts need
recompilation to adopt this policy; these changes are local and unpushed.

## Automatic reference matching — 2026-10-09

Planning, recompilation and brief edits resolve unambiguous attached reference
names in ordinary text into canonical @Name mentions. Only references attached
to the project are eligible. The Director also selects references from their
supplied descriptions when their visual content is used in the scene. Duplicate
names are not guessed. Quoted title lettering and dialogue do not attach character
images. Title cards can use a location solely for its palette/style; a generic
room-palette phrase is matched only when a single attached location is clear.
Colour lists between the room name and "palette" are supported (for example,
"the bedroom’s approved charcoal, pink, lavender, and blue palette").
The Director defines this as a style source without rendering the room or its
characters. Ambiguous locations require context rather than arbitrary selection.

Compiled image selections remain intact when server jobs commit: changing their
order after compilation could associate Picture labels with the wrong images.
When restoring canonical mention order, the parser remaps Picture labels to keep
the same image identity. Name matching and label remapping have focused tests.
These rules apply to all users and projects, using only their attached references.
Saving a brief or submitting a change request automatically compiles the prompt;
change submissions pass the exact current textarea value. Twelve focused tests,
TypeScript and targeted lint pass. Existing prompts need recompilation to adopt
these rules. This frontend release requires Vercel deployment; no worker-image
rebuild or database migration is needed for reference matching.

Existing plain-name scene briefs also resolve reference tags when displayed,
so linked subjects appear as clickable mentions without requiring a rewrite.
Quoted names remain literal text. This display correction is local.

## Mandatory Director skill consultation — 2026-10-09

The OpenAI request requires a tool call instead of leaving skill consultation
optional. Output validation still rejects responses without a shell call.
Provider request tests verify this requirement; the palette matcher regression
uses the exact title-card colour-list wording. These follow-up changes are local.

## Brief persistence verification — 2026-10-09

Playwright reproduced brief edits reverting on reload for generated clips.
The live database's `comfyTR_guard_validated_clip` trigger rejected the pending
revision with `Validated clips are immutable`; the browser incorrectly reported
that database error as an invalid model result. Migration
`20261008224511_comfytr_edit_completed_clips.sql` is applied to the linked
database and mirrored under `docs/workspace/supabase/migrations`. It permits
owner edits to completed clips while preserving readiness and ordered validation
checks. Save errors now retain the database's message.

Authenticated prompt revisions now enqueue a durable Supabase job before calling
OpenAI. The saved brief and references survive reload or browser closure; the
server commits the compiled prompt and history atomically. A database lock allows
one active prompt edit per project, and stale browser saves cannot overwrite a
newer compiled revision. Provider failures preserve the saved brief for retry.

Verified in Playwright on 2026-10-09: HTTP 202 submission, HTTP 409 for a second
project edit, progress overlay after reload, and successful compilation after
closing the browser. The first clip retained `@MiaRoom` and three references;
the database reported revision 6 and no pending brief. Rollback SQL tests cover
leases, recovery, persistence, conflicts, and access controls. TypeScript and
targeted lint pass; the studio still has two existing story-effect lint errors.

Recovery runs locally every 30 seconds and in production through the Supabase
`clipweave-director-recovery` minute schedule calling `/api/cron/director-jobs`.
The production route requires deployment of these local changes. If setting
`CRON_SECRET`, configure the matching cron Authorization header as well.
`DIRECTOR_MAX_CONCURRENT_JOBS` defaults to 3 shared active jobs (range 1–10).
Jobs have a six-minute lease and at most two processing attempts. Finished job
receipts are pruned after seven days; prompt revision history remains available.

Completed-job polling is keyed to the stable project route, so refreshing project
data does not reset job observation and repeatedly reload the detail page.
Playwright confirmed one document navigation, stable polling, and a visible clip
after waiting 15 seconds on the affected project.

Platform voices now appears before Private voices and is selected initially.
A spinner accompanies “Loading voices…”; filters and empty states wait for the
initial load. These behaviors passed a delayed-response Playwright test.

Vercel Hobby is suitable for limited personal testing, not a promise of scale:
its function duration and monthly compute quotas still apply, as do OpenAI rate
limits and costs. Use Fluid Compute for the configured 300-second function
budget. Hobby is restricted to personal, non-commercial use. The durable queue
controls bursts but does not remove those limits. Deployment status: these changes are included in the 2026-10-09 frontend release;
verify the Vercel deployment before relying on production recovery.

## Motion fidelity profiles — 2026-10-08

Clip cards now have a **Motion fidelity** setting separate from the existing
resolution-oriented Quality setting. **Standard** uses the current MiniMax H3
INT8 diffusion model and the existing Vast endpoint. **Enhanced** uses the
BF16 diffusion model, but stays unavailable until its own Vast endpoint is
configured. A continued take inherits its profile from its first clip; the
application rejects mixed-profile chains so their motion-context cache cannot
be reused across incompatible models. The edited brief and its linked references
are persisted to Supabase before the Director request begins, so a reload keeps
the pending revision while the durable server job completes its compilation. Saving an edited scene
brief automatically recompiles its H3 prompt; a retry action appears only if
that automatic update fails. Until the dedicated pool is active, the disabled
selector option reads `Enhanced (coming soon)` without an additional
configuration message.

20261008000001_comfyTR_render_profiles.sql adds render_profile to clip and
render-job records. The server, not the browser, selects the matching UNET,
writes the profile to the queued job, and routes that job to its matching Vast
endpoint. Configure VAST_BF16_ENDPOINT_ID, VAST_BF16_ENDPOINT_NAME, and
optionally VAST_BF16_MAX_WORKERS to enable Enhanced. Standard remains backward
compatible with endpoint 38350; it can also be explicitly configured through
VAST_INT8_ENDPOINT_ID, VAST_INT8_ENDPOINT_NAME, and VAST_INT8_MAX_WORKERS.

### Enhanced pool provisioning status — 2026-10-09

The shared image is published as
`ghcr.io/ddstar1/comfyui_minimax_h3_extender:vast-ac3fd67`.
Enhanced uses Vast endpoint `40231` (`clipweave-minimax-h3-bf16`),
workergroup `50229`, and private template `758183` with hash
`1b7ab983996ccb2401a1dd28df5e5960`. The earlier incomplete template
`756333` is not used.

The template selects `H3_RENDER_PROFILE=enhanced`, a 150 GB disk, one GPU
with at least 80 GB VRAM, and at least 96 GB system RAM. Offers are capped
at $1.20/hour for GPU compute. The endpoint normally parks at zero workers;
an Enhanced request restores capacity. Standard keeps its separate INT8 pool.

Local configuration now sets `VAST_BF16_ENDPOINT_ID=40231`,
`VAST_BF16_ENDPOINT_NAME=clipweave-minimax-h3-bf16`, and
`VAST_BF16_MAX_WORKERS=1`. These variables are also configured for Vercel production and preview.
Production deployment `dpl_3xdKYCCQafuVRiwFTTM7NYkxEH4B` is READY, and
`https://www.clipweave.xyz/api/render-profiles` confirms Enhanced is enabled.
The live startup check allocated RTX 6000D worker `55016642`; it is pulling
the shared image. A live BF16 GPU render has not yet been verified.

> **Moving to another system?** See [Project structure and setup](docs/project-structure/README.md).

## Changes on 2026-10-07 — R2 media, longer stories and account navigation

- **Private R2 media.** New reference images use `references/` and new voice
  files use `audio/` at the root of the configured private R2 bucket. The app
  signs every read through its own API. Existing legacy Supabase Storage paths
  remain readable for compatibility, but active ClipWeave reference and audio
  media has been moved to R2.
- **Story planning.** The Director accepts signed URLs from the configured R2
  endpoint, as well as legacy Supabase reference URLs. A project can now plan
  up to 24 ten-second clips, which supports longer vertical or horizontal
  stories. A project still selects at most nine reference images at once.
- **Account navigation.** Signed-in visitors see account initials in the
  desktop and mobile account control. Mobile uses this control instead of a
  hamburger menu; its full-width dropdown includes the normal site links and
  opens over a dismissible backdrop. Account and carousel controls opt out of
  generic loading spinners because they already change state immediately.
### Follow-up fixes on 2026-10-07

### Studio workflow and render feedback follow-up — 2026-10-07

- **Project references.** Story planning and clip editing now use a large in-place **Add reference to project** picker. It adds existing library images to the active project without navigating away, and clip-level selection remains limited to references already attached to that project.
- **Prompt direction and continuity.** The Director produces richer H3 scene direction with explicit emotion, emotional transitions, physical orientation, camera movement, and reference roles. Continued scenes are the default; switching a generated clip between continuation and a cut requires the same deliberate regeneration flow that resets dependent clips.
- **Prompt and render state.** One project cannot run competing prompt or continuity edits. The active clip shows an in-section processing overlay, while other edit actions explain that a prompt update is already running. On reload, the studio uses only each clip's newest render job, so an old failed attempt cannot hide a newer completed video; only live jobs resume polling.
- **Studio feedback.** Creating a clip plan, loading the reference library, and deleting a reference show compact spinners. Clips needing attention show a live red information marker; blocked generation feedback shakes the relevant message, and render errors are presented in red.
- **Reference uploads.** Browser uploads use image compression before storage when appropriate, while the server verifies and optimizes reference media larger than 1 MB before it is used in render payloads.
- **Voice-reference limits and silent clips.** MiniMax H3 receives at most three character voice references per clip when the compiled scene contains spoken dialogue. Explicitly silent clips do not receive character voice samples, preventing voice-like audio from leaking into applause, ambience, or movement-only scenes. Their combined reference-audio budget is 15 seconds: one voice can retain 10 seconds, two voices use 7.5 seconds each, and three voices use 5 seconds each. The worker trims excess source audio before generation rather than spending GPU time on a rejected job.
- **CORS-safe, size-safe R2 rendering.** Reference previews still use short-lived
  signed R2 URLs, but clip generation sends only an owned R2 path to the render
  route. The server verifies ownership, downloads the optimized original, and
  constructs the worker payload. This keeps R2 private, avoids a bucket CORS
  allow-list requirement for `https://www.clipweave.xyz`, and keeps the browser
  request below Vercel’s serverless body limit.
- **Reference mentions.** Clip scene briefs use ordered `@ReferenceName`
  mentions. Their order is the same as the clip's `referenceIds` and therefore
  defines the MiniMax `<Picture N>` order. The Director contract enforces this
  for newly planned or revised clips.
- **Studio collection state.** Project filters are **All projects** and
  **Examples**. A project whose every clip has a generated video carries a
  faint-green **Finished** badge.
- **Mobile account dropdown.** The account dropdown is full-width on small
  screens, uses the same 70px top edge as the mobile navigation bar, and opens
  above its dismissible backdrop without a visible gap.
- **Local development.** `npm run dev` runs Next.js with Webpack rather than
  Turbopack because this workspace hit a Turbopack HMR subscription loop that
  could abort in-flight render submissions during development.
- **Reference-ready rendering.** Clip generation stays unavailable while the
  signed-in account's reference library is loading. If that request fails, the
  editor gives a recovery message instead of treating valid references as
  unavailable.
- **Composition fidelity.** The shared Director treats a creator's corrections
  to prop placement, orientation, pose, framing, light, and motion as hard
  visual constraints. It specifies important objects concretely and avoids
  inventing stands, holders, or changed orientations in later projects.

- **Durable prompt revisions.** A successful Director revision is written to the
  account project before a clip can be regenerated or rendered. Delayed autosave
  work resolves the latest project state at execution time, so it cannot restore
  an older prompt after a refresh.
## Changes on 2026-10-05 — authentication stays on the current page

Email/password sign-in and immediate-session signup close the landing auth modal
and refresh the current page without navigating to Studio. Google OAuth and signup
confirmation emails use the initiating page's origin, pathname and query string
as their return URL, including pages outside `/studio`. Add these return URLs
(or the appropriate domain path wildcard) to Supabase Auth's redirect allow list
for each deployed domain and local development. Password recovery still uses
`/reset-password`; an explicit **Open studio** click still opens Studio.

## Changes on 2026-10-05 — mobile hero and interaction feedback

- **Mobile hero.** The cinematic hero frame becomes a full-section background
  below 620 px. Its UI chrome (timeline, prompt card, labels and scene copy) is
  hidden, while ClipWeave cream and forest-green overlays preserve readable
  copy and fade back into the page at the lower edge. Supporting copy has a
  faint white text edge for contrast.
- **Compact prices.** The Normal price and Invite 5 friends cards stay side by
  side on phones and use compact labels: `10s clip` and `1 min video`.
- **Navigation stability.** `useSignedIn` exposes its initial loading state so
  the Referrals item is reserved before the mobile menu opens for a signed-in
  account; it no longer waits for a separate referral RPC before appearing.
- **Press feedback.** `LandingInteractionFeedback` adds a small spinner to the
  exact landing-page or navigation link/button that a visitor presses. It clears
  after local actions and persists through page navigation.

- **Voice library and generation.** The dedicated `/studio/voices` page separates
  private and platform voices with responsive tabs. Creators can design, edit,
  preview and delete only their own generated voices; admins can inspect both
  catalogues. All voice creation runs through Vast, survives browser reloads,
  displays queued/running/ready feedback, and supplies a signed WAV preview
  when complete.
- **Voice analytics.** Admin analytics now include every platform and private voice attempt, with its status and creator where applicable. Voice endpoint costs remain explicitly unknown until Vast returns a billable runtime record.
- **References.** Reference settings support platform and owner-created voices,
  with deletion kept in the settings modal. The delete control now shows an
  in-button spinner and removes the reference card immediately after the
  database deletion succeeds while storage cleanup continues in the background. New reference names are unique per account, ignoring casing and surrounding spaces; existing duplicate library entries remain available.
- **Projects and full stories.** A project card reads **Finished** only after
  every clip has generated video. The sidebar shows a Projects loading spinner;
  project and reference tabs remain sticky while scrolling, and filtered cards
  scale in and out. Individual clip generation is unavailable while a full
  story generation is running.
- **Examples and continuity.** The homepage retains its original stories and
  adds **Last Train to Haneul** and **Red Signal: The Extraction**, each with
  individual scenes and a playable full-story option. The Haneul references and
  rebuild/seed helpers are kept in the repository.
- **Interaction feedback.** Landing links and buttons show brief press feedback
  where navigation may take time; controls that already provide their own
  feedback, including the menu and Open studio actions, are excluded.
## Changes on 2026-09-30 — referrals, account-only waitlist and landing updates

- **Referrals.** Every account has a code (`comfyTR_custom_users.referral_code`)
  and a link, `/?ref=<code>`. `AccountActions` (root layout) remembers the code
  and, after sign-in, calls `comfyTR_claim_referral`: only accounts created in
  the last 7 days can claim, once, and never their own code. An account that
  referred 5 accounts pays GPU cost only (no ClipWeave fee) until November 1
  (`hasReferralReward` in `src/lib/server/waitlist-pricing.ts`).
- **`/referrals` page.** Shows the link with Copy, WhatsApp and X sharing,
  progress toward 5, and the people who joined (first name plus an email masked
  to three characters each side, from `comfyTR_my_referred_accounts`). Signed-out
  visitors are asked to sign in. The landing account and mobile menus link to it
  when signed in; the wallet shows a short summary.
- **WhatsApp status templates** (`src/components/status-templates.tsx`), the
  last section of `/referrals` for signed-in users: a full screen-width,
  swipeable row (arrows on desktop) of twelve 1080x1920 pictures in
  `public/status/` with captions that include the viewer's referral link. The
  order is shuffled after each referral-page load, so the share options feel
  fresh while every picture keeps its matching caption.
  Their messages explain the product's value: turn a story into a film, keep
  characters recognisable between scenes, direct without editing skills, plan
  scenes before generating, carry reference images across the story, review
  individual clips before the final cut, invite friends to tell stories, and
  show an illustrated story world plus four product-workflow posters: story-to-film, connected references, correcting one clip, and merging approved clips. Share sends picture and caption through
  the phone's share sheet (and copies the caption, since WhatsApp Status often
  drops the text); Picture downloads it and Caption copies it. The launch/price
  line in the fourth caption follows the launch date and offer end. Poster
  compressed WebP backgrounds live in `public/status/backgrounds/`; regenerate the final
  pictures with `python scripts/make-status-images.py` (Pillow, Windows
  Georgia/Segoe UI).
- **Every account is on the waitlist.** `AccountActions` joins each signed-in
  ClipWeave account (`comfyTR_join_waitlist_account`, once per browser session),
  so every account gets the waitlist price until November 1. The card shows a
  signed-in visitor's place; "Join the waitlist" opens sign-in for signed-out
  visitors, and the nav hides its waitlist links when signed in. The anonymous
  `comfyTR_join_waitlist` is no longer executable from the browser. Public and
  referral emails are masked to three characters each side
  (`comfyTR_mask_email`, migration `20260930000005`).
- **Landing prices** (`src/lib/landing-pricing.ts`) are approximate and assume
  ~$0.08 GPU per clip: about N150 per clip / N900 per minute until November 1
  (3-cent fee), N110 / N650 with the referral reward, N240 per clip after
  (10-cent fee); USD outside Nigeria. Update them when the fees change.
  `PriceCompare` (`src/components/price-compare.tsx`) shows them as a
  "Normal price" / "Invite 5 friends" card in the landing hero and on
  `/referrals`. The hero and site description no longer quote a 3-minute price.
  The waitlist section says generation opens 6 October and shows ~40% off for
  every account (`WAITLIST_OFFER_DISCOUNT_PERCENT`), replacing the unapplied
  "20% off for the first 10 customers".
- **Shared navigation.** Contact and `/referrals` render `LandingNav`. The nav
  carries its own colour tokens and links to `/#how-it-works` and `/#waitlist`
  so it works from any page. The finished-story showcase has the shareable
  anchor `/#examples`; sections with an `id` on the landing page have
  `scroll-margin-top: 96px` so jumps stop below the 82px sticky nav.
- **How-it-works layout.** The heading card pins 16px below the nav (`top: 98px`,
  `86px` on phones). `LandingStepCards` measures its clearance as heading height
  plus its pinned offset plus 4px. On phones (<=620px) the first step card
  starts 20px below the heading, each next card 18px lower. Step cards no
  longer have a 260-330px minimum height: the title sits 28px under the icon
  row and each card is as tall as its content.
- Migrations `20260930000001`–`20260930000005` in `../supabase/migrations`
  (all applied).
- **Shared login.** `general_db` `auth.users` has INSERT triggers for three apps
  (ClipWeave, trades, gadget), so every signup is copied into each app's user
  table. `comfyTR_custom_users` therefore also holds non-ClipWeave accounts.

## Changes on 2026-09-28 — landing example-project carousel

`src/components/landing-example-carousel.tsx` owns the two landing examples
(moved out of `page.tsx`). It is a **custom stacked-cards carousel**, not
Swiper: Swiper's Cards effect could not centre the stack with the requested
layout, so the component reproduces the effect itself.

- **Layout.** Each card is **90% of the screen width**, centred. All cards share
  one CSS grid cell (`.cardStack`), so the stack is as tall as the tallest card;
  cards behind the active one are offset 22 px, rotated 2.5 deg and scaled down
  per step (up to three), peeking out on either side. The stage is full screen
  width (`.cardStage`, `overflow-x: clip`), so the page never scrolls sideways.
- **Controls.** Previous/next arrows sit 8 px from the screen's left and right
  edges in a sticky rail (`.exampleArrowRail`, `top: calc(50vh - 21px)`), so
  they stay at the middle of the screen while the tall cards scroll past, and
  stop at the carousel's bottom edge. Dots sit under the cards.
- **Behaviour.** Navigation **rewinds** (next on the last card returns to the
  first; no infinite loop). The front card can be dragged or swiped sideways
  (70 px threshold); gestures starting on the video, links or buttons are
  ignored so their controls keep working, and vertical page scrolling is not
  blocked. Left/right arrow keys work. Autoplay advances every 6 s and pauses on
  hover, while dragging, while an example video plays, in a background tab, and
  for reduced-motion users. Inactive cards are `inert` and hidden from
  assistive technology.
- Verified in Playwright at 1366 px and a Pixel 7 viewport: card width, arrow
  positions while scrolling, arrows, dots, rewind, swipe and autoplay.

`LandingShowcaseVideo` is reusable for both examples, and the preview helper
(`signedShowcasePreview`) falls back to the source project's clip rows when a
showcase has no fixed clip IDs. **The Light Still On is rendered** (2026-09-29):
it was rendered at Standard in a copy of the showcase in a non-admin account
(project `2b547507-...`). The three videos were copied in R2 into the admin
source project's own prefix (`<admin owner>/ded2f4bb-.../<clip>/`) and its clip
rows updated from the copy (prompts, render settings, references mapped by
mention name), so deleting that copy does not affect the landing page. Clips 2
and 3 continue clip 1, so **Full clip** plays clip 3's take. The copied clips
have no `comfyTR_clip_video_assets` rows (that table requires a render job), so
re-rendering them later will not archive or delete the old files automatically.

The landing navigation is CSS-sticky from the first render; the scroll listener
that added `navPinned` was removed.

## Changes on 2026-09-28 — compact mobile clip sequence

On narrow Studio layouts, the full-story action now sits 12 px below the story
heading instead of 28 px, keeping the start of a sequence visible without a
large empty gap. While the sequence becomes sticky during scrolling, it scales
from full size to 50% over 132 px of scroll. Its compensating width keeps the
rail edge-to-edge at either scale. Each clip index is a 15 px, high-contrast
badge positioned at the card's top-left corner, rather than inside the video
thumbnail, so it remains visible when the sequence is scaled down.

The transformed rail is outside the narrow layout's grid. Its temporary wider
width therefore cannot stretch the detail editor or shift the rail sideways;
the editor retains both page gutters and a 20 px separation after the rail.

The **Projects** and **Reference library** Workspace entries are real links to
`/studio` and `/studio/library`. A standard click keeps in-app navigation;
modified clicks retain normal link behavior, including opening either surface
in a new tab.

For any cut that starts with a visible character, Director now requires an
opening state in the readable scene brief and compiled H3 prompt: position in
the frame and setting, body orientation, gaze, immediate emotion, and first
small action. References establish identity and appearance rather than the
default pose, eye line, or framing. Recompiling applies this to an existing
draft; completed renders are unchanged.

## Changes on 2026-09-28 — account-library loading states

Projects and the Reference library now keep the temporary sample cards out of
the main grid while an authenticated account is loading. Each surface shows a
compact spinner, a plain-language loading message, and three layout-matched
skeleton cards instead. The project count becomes an ellipsis until the saved
project summaries arrive; the reference count reads **Loading references**
until the signed-in account's library request completes. If the reference
request fails, its existing error banner remains available with **Try again**.

This prevents example or partial local data from being mistaken for the
creator's complete saved workspace.

## Changes on 2026-09-28 — public contact and persistent landing navigation

`/contact` gives creators a short description of ClipWeave, the support email
`support@clipweave.xyz`, and a WhatsApp link. It also explains that visitors may
have found ClipWeave through a Facebook or TikTok story video. The landing
navigation includes a **Contact** link at desktop and mobile widths.

`src/components/landing-footer.tsx` is the one shared footer for `/` and
`/contact`. It contains Contact and policy links, company details, and the
creator sign-in action. On phone widths, the policy links use two columns.

The landing navigation is sticky from the first render; it no longer listens
for scroll position or slides into view after 108 px. On phones, opening the
navigation places a dark, 12 px-blurred backdrop over the rest of the page. The
backdrop and menu enter and leave together in 400 ms; tapping outside or
pressing Escape closes the menu. Reduced-motion preferences skip these
transitions.

The owner analytics overview includes **Your video commission**. It is the
recorded revenue less known provider cost for completed Vast/RunPod video
generations in the selected period. The panel also displays the configured
target per video: `VAST_PROFIT_CENTS` (default 10 cents) and
`CLIPWEAVE_MARGIN_CENTS` (default 30 cents). This is not net profit and does
not treat unknown provider cost as zero.

Browser coverage for these public surfaces is in `e2e/contact.spec.ts` and
`e2e/landing-nav.spec.ts`.

## Changes on 2026-09-28 — lower Supabase request volume

Authenticated application routes now verify the bearer token with
`supabase.auth.getClaims(token)` in `src/lib/server/render-auth.ts`. With
asymmetric Supabase JWT signing, the SDK verifies the token against cached JWKS
keys instead of making an `/auth/v1/user` request for every API call. The
returned object intentionally contains only the verified claims routes need:
the account id, email and display name. The Director route uses the same helper.
If this Supabase project is switched to symmetric JWT signing, `getClaims()`
falls back to a network validation request and this reduction no longer applies.

Studio project details load when a user opens a project or explicitly retries.
Autosave persists only changed full projects after its debounce and does not
reload the selected project. When a newly created project is opened before its
first autosave, Studio saves that project only and continues with its local
state; it does not save unrelated drafts or issue a follow-up detail read.
This keeps project, clip and reference reads bounded during normal editing.

## Changes on 2026-09-28 — public examples and creator-facing briefs

### Published examples

The owner can create a project under **Examples**, build it normally, and use
**Publish to site** in its project settings. An unpublished source has a light
yellow **Unpublished** badge; a published source has a green **Published**
badge. These owner controls are not available to ordinary accounts.

`POST /api/showcase/seed` runs when an authenticated account opens Studio. It
creates one idempotent, account-owned copy of every published source project.
Copies appear only under **Examples**, never in **All projects** or **My
drafts**. A user can change, regenerate, or delete their copy without changing
the source or any other account. Republishing a source never overwrites an
existing copy; new accounts and accounts that do not yet have that template
receive the newer source version on their next Studio visit.

The source project’s immutable R2 clip media is reused by copies: copied clip
rows point to the same `r2:videos/...` object and the signing route checks that
the requesting account owns a row pointing to that exact object. This avoids
duplicating an MP4 per account. A user-generated replacement is written under
that user’s own R2 prefix. Do not delete a published source project while its
copies are in use: its source media is shared. A future unpublish/delete flow
should retain or migrate that media before deleting the source.

The initial published templates are **Last Train in Kyoto** and **The Light
Still On**. The landing page plays signed Kyoto clips and opens the matching
account copy after sign-in; signed-out visitors first see the auth modal.

### Landing page and Studio

- The landing page has playable example projects in a stacked-cards carousel
  (see the 2026-09-28 carousel section above), each with a **Full clip** control
  (merged export, or the final cumulative take) and clip-number controls for
  inspecting individual moments, and a **Why ClipWeave** Swiper carousel with
  keyboard/manual navigation, automatic movement, reduced-motion support, and
  responsive card counts.
- Studio project cards prefer the opening frame of the first generated clip as
  their cover. They fall back to the chosen project/reference image and then a
  placeholder. Cover-video URLs are short-lived signed URLs, never public R2
  paths.
- A clip description is presented as a **Scene brief**: the readable story
  version, distinct from the hidden H3 prompt. Long briefs collapse to four
  lines with a read-more control; editing opens a dedicated modal. The Director
  writes two to four plain-language sentences covering the subject, action,
  setting, mood, camera and sound. Spoken dialogue appears with the exact line
  in quotation marks and a named speaker. The hidden H3 prompt is a fuller
  production blueprint: each ten-second clip has timed story beats, framing,
  blocking, eye lines, physical-object staging, lighting, camera movement, and
  separate diegetic and non-diegetic sound direction. Reference-generation
  prompts normally use a 350–500-word `detailed_description`.
- If a revise response appears to target a different clip, ClipWeave leaves the
  clip unchanged and explains that no changes were made. Existing story,
  scene-brief and H3-prompt data remain intact.

### Storage and verification

Generated clips and exports stay private in the R2 `videos/` prefix. Replaced
clip media and stale exports are removed immediately where possible, with an
hourly `/api/cron/video-cleanup` sweep for missed removals. Deleting a project
cleans its owned R2 prefix and continuity cache; this intentionally does not
remove shared published-example source media from a user copy.

Reference images larger than 1 MB are resized only when necessary (maximum
2048 px, WebP quality 0.92); files at or below 1 MB are uploaded unchanged.
Playwright landing-page checks are in `e2e/landing-carousel.spec.ts` and
`e2e/landing-examples.spec.ts`.

## Changes on 2026-09-26 and 2026-09-27

Supersedes conflicting statements in the 2026-09-25 section below.

| Area | Change | Where |
| --- | --- | --- |
| Render profile | 15 steps; Draft/Standard/High 0.2/0.4/0.6 MP. The step count is one constant shared with the route's safety check (a mismatch once rejected every render for about 15 minutes) | `src/lib/render-workflow.ts` (`RENDER_STEPS`, `dimensions`) |
| High paused | Picker option disabled; the route returns 409 before reserving credit | `studio.tsx`, `src/app/api/renders/route.ts` |
| Minimum balance | $0.50 (`VAST_MIN_BALANCE_CENTS = VAST_RESERVE_CENTS`) | `src/app/api/renders/route.ts` |
| Stalled workers | A started Vast job with no progress for 10 minutes is failed and refunded, on status polls and in the five-minute Supabase cleanup | `failStalledVastJob` in `src/lib/server/vast-dispatch.ts` |
| GPU telemetry | `worker_metadata.vast_market` (offers matching the filter, cheapest price, GPU types, workers running) when a render queues; `waiting_ms`, `cold_boot_ms`, `vast_worker` (GPU, VRAM, RAM, TF, reliability, location, price, ids) at hand-off; shown under Details in `/admin` | `vastMarketSnapshot`, `vastWorkerFor` in `src/lib/server/vast-render.ts` |
| Visual direction | Shared list with the picker hint and a director instruction per option; new default "Match my references" | `src/lib/visual-directions.ts`, `src/lib/server/director.ts` |
| Director | Suggestions and @mentions only on clips where the subject appears; recompile results that match another clip are rejected (`reviseResultMatchesTarget`) and a plain recompile keeps the owner's wording | `director.ts`, `src/lib/studio-model.ts`, `tests/director-revise.test.mjs` |
| Uploads | Reference images at or below 1 MB are uploaded untouched. Larger images may be resized to 2048 px and re-encoded as WebP (0.92); Safari keeps the original if WebP encoding is unavailable. | `src/lib/image-upload.ts` |
| Network drops | Browser network errors ("Failed to fetch", "Load failed", "NetworkError") keep a render followed instead of failing it | `isTransientRenderStatusError` in `src/lib/render-status.ts` |
| Full stories | When a run ends, the page reads each unfinished clip from the database so Merge enables without a reload | `studio.tsx` |
| Merge | One button merges and downloads (signed attachment URL); no preview; after a dropped merge request it keeps checking and downloads when the server finishes | `src/components/project-merge.tsx` |
| Project covers | A project without a chosen cover uses its first linked reference image; projects without either keep the placeholder | `src/lib/project-store.ts`, `studio.tsx` |
| Access | Signed-out `/studio` redirects to `/`; homepage Log out; `/admin` shows a 404 page to non-owners (`GET /api/admin/access`) | `studio.tsx`, `landing-auth-button.tsx`, `admin-shell.tsx` |
| Admin | Analytics reset (`analytics_since`, undoable); responsive voice library; admin and private voice creation both use Vast | `src/app/api/admin/*`, `api/user-voices/*`, `admin-voices.*`, `src/lib/server/vast-voice.ts` |
| Browser tests | Playwright, `npm run test:e2e` | `playwright.config.ts`, `e2e/` |
| Showcase examples | The landing page plays a signed R2 scene from Last Train in Kyoto. `Open studio` creates one idempotent account-owned copy of Last Train and The Light Still On, including editable reference records. Kyoto reuses immutable R2 media, so each account does not duplicate MP4 storage. The Light Still On source is rendered too (three continued Standard clips), and copies reuse its R2 media the same way. | `src/app/api/showcase/*`, `src/lib/server/showcase/examples.ts`, `20260928000001_comfyTR_showcase_examples.sql` |

Voice generation uses Vast for both platform and private voices. `VAST_VOICE_ENDPOINT_NAME` optionally overrides the default `clipweave-qwen-voice` endpoint. `HF_TOKEN` is a **Vast account** variable used by
workers, not a Vercel one.

## Current state — 2026-09-25

This section supersedes the dated sections below. See also the
[API route map](src/app/api/README.md), the
[server module map](src/lib/server/README.md) and the
[Vast operations runbook](docs/VAST_OPERATIONS.md).

**Authentication email.** Resend delivers Supabase Auth email as
`support@clipweave.xyz`; forgot password, reset password and sign-up
confirmation were built afterwards. Status and the current auth code
are in [docs/AUTH_EMAIL_HANDOFF.md](docs/AUTH_EMAIL_HANDOFF.md).

### Rendering on Vast

Production renders on Vast.ai endpoint `clipweave-minimax-h3` (`38350`).
`renderProvider()` in `src/app/api/renders/route.ts` returns Vast unless
`CLIPWEAVE_RENDER_PROVIDER=runpod`; a missing setting can no longer fall back to
RunPod (it did once on 2026-09-25, before `3185cf4`).

1. `POST /api/renders` validates the workflow, checks the wallet, reserves
   credit, stores the worker payload privately in R2 at
   `dispatch/<jobId>.json`, marks the job `vast:waiting:<jobId>` and returns
   202 immediately.
2. `dispatchVastJob` claims the job atomically (`vast:dispatching:<jobId>`),
   asks Vast's router once for a ready worker, and either requeues it or
   starts the render with fresh delivery URLs and records the host's hourly
   price in `worker_metadata.vast_rate_cents_per_hour`. It runs on the submit
   request and on every status poll, and `dispatchUntilAssigned`
   (`src/lib/server/vast-dispatch.ts`) keeps it going without a page: three
   minutes of attempts after the submit responds (`after()`), then a signed
   call to the internal `POST /api/renders/dispatch` starts the next window in
   a fresh invocation, until the job is assigned or an hour passes. The five-minute Supabase
   cleanup restarts the chain for any waiting job. A router request lives for a 60 s replay
   window: the job reuses its request index for 50 s so polls do not pile up
   requests, then starts a fresh one. Reusing an expired index registers no
   demand, and Vast never wakes a worker (fixed in `3466012`).
3. The worker posts progress to `/api/renders/progress` and finishes through
   `/api/renders/complete` or `/api/renders/fail`, all signed with a one-use
   delivery token. Callbacks default to `https://www.clipweave.xyz`, because
   the bare domain redirects and workers do not follow redirects.
4. A queued job with no worker after an hour is refunded on the next poll or by
   the hourly cleanup.

### Full-story runs

`src/lib/server/story-runner.ts` drives runs on the server. Starting a run
submits its first clip; each completion or failure callback advances the run
after responding. The server builds each clip's workflow with the same
`assembleH3Workflow` the Studio uses and submits it through
`POST /api/renders`, signed as the owner (`src/lib/server/internal-render.ts`);
wallet reservations use the service-role functions
`comfyTR_reserve_render_for_owner` and `comfyTR_release_render_for_owner`. The
page only follows the active job, and its "advance" call is a safety net that
uses the same server path. A project has at most one active render, so
concurrent advances cannot submit twice.

### Pricing

A Vast render needs $0.50 available and holds that $0.50 (`VAST_RESERVE_CENTS`,
which `VAST_MIN_BALANCE_CENTS` equals; raised from a $1.00 minimum on 2026-09-27). On completion it is charged the recorded host rate for
its cold-start and render time plus `VAST_PROFIT_CENTS` (default 10), capped at
the hold; the rest is refunded. From launch on **October 5, 2026**, the same
email address that joined `comfyTR_waitlist` receives the launch rate through
**November 1, 2026**: `VAST_WAITLIST_PROFIT_CENTS` (default 3) replaces the
normal margin. At the current exchange rate and observed worker timings this is
approximately ₦100 for a 10-second clip, about 50% off the approximate ₦200
standard rate. Failed or unassigned renders refund
in full. The owner account is exempt (`src/lib/server/billing-access.ts`).
Top-ups use Flutterwave ($2 to $1,000). The wallet shows tokens:
`balance_cents / 10`.

The public landing page uses Vercel's `x-vercel-ip-country` header (or
Cloudflare's `cf-ipcountry` fallback) only to choose how these approximate
prices are displayed: Nigerian and unknown locations see naira, while other
locations see USD. It does not alter the actual render charge or wallet rules.

### Progress UI

`src/lib/render-progress.ts` maps worker stages to percentages (preparation
0-20%, sampling 20-90%, finishing and saving 90-100%) and estimates time left
from the measured step time. The clip card shows the percentage before
"Generating"; the Generate button carries a flush progress bar and an
elapsed / time left / done row; "Rendered in m:ss" is shown afterwards.

### Storage cleanup

`src/lib/server/video-cleanup.ts` deletes replaced (archived) clip videos and
merged exports that no longer match their project as soon as they are replaced:
on render completion, chain regeneration and new exports.
`GET /api/cron/video-cleanup` sweeps anything left, and
`GET /api/cron/vast-cleanup` restarts queued Vast hand-offs and destroys idle
Vast workers after 30 minutes without renders, parking the endpoint
(`max_workers=0`) until the next render. It runs every five minutes through
Supabase Cron (`clipweave-vast-cleanup` in `general_db`), so a full-story render keeps recovering even if its original
serverless request ends. The GitHub workflow remains as an hourly cleanup
backstop; both routes are open unless `CRON_SECRET` is set.

### Studio UI fixes on 2026-09-25

All in `src/app/studio.css` unless noted, verified in the browser at desktop
and phone widths:

- The project header hides the placeholder icon and "Visual direction for your
  project" caption when there is no cover image, keeping the gradient
  (`.project-hero .photo-placeholder > *`).
- Lock notes ("Frame size applies to every clip…", "Settings are locked…") keep
  the icon beside the text, vertically centred, with the text free to wrap
  (`.lock-note`; markup in `src/components/studio.tsx`). A global rule renders
  SVG icons as blocks, which had put the icon on its own line.
- The selected clip card is darker (`#eef3e6`).
- On desktop the clip sequence panel keeps a fixed height of
  `calc(100dvh - 40px)`, so it sits 20 px from the top and bottom of the
  viewport while sticky.

### Environment variables added on 2026-09-25

| Variable | Where | Purpose |
| --- | --- | --- |
| `CLIPWEAVE_RENDER_PROVIDER` | Vercel production: `vast` | `runpod` switches back; anything else means Vast |
| `VAST_MAX_WORKERS` | Vercel production: `3` | Worker limit restored when a parked endpoint is used |
| `VASTAI_API_KEY` | Vercel production | Vast account key (endpoint key, routing, instances) |
| `VAST_PROFIT_CENTS` | optional, default 15 | Profit added to the GPU cost per render |
| `VAST_WAITLIST_PROFIT_CENTS` | optional, default 3 | Profit for waitlist accounts before the November 2 UTC cut-off |
| `VAST_GPU_COST_CENTS_PER_HOUR` | optional, default 30 | Fallback rate if the host price could not be recorded |
| `VAST_COLD_WORKER_IDLE_MINUTES` | optional, default 20 | Shared pool cleanup threshold in minutes. Dedicated rentals have a separate 10-minute idle billing limit. |
| `VAST_WARM_MINUTES` | legacy; ignored | Superseded by the one-hour post-render idle policy (`inactivity_timeout: 3600`). |
| `RENDER_CALLBACK_ORIGIN` | optional | Callback origin; defaults to `https://www.clipweave.xyz` |
| `CRON_SECRET` | optional | Makes the cron routes require `Authorization: Bearer <secret>` |

For local testing against Vast, a public HTTPS tunnel (for example ngrok) is
needed so workers can reach `RENDER_CALLBACK_ORIGIN`.

## Current implementation — 2026-09-23

This checkpoint supersedes the September 21 restoration note below: full-story
generation and its persisted run state are present in the current codebase.
**Generate full story** opens a clip picker with Select all and chain-level
continuity grouping. Unfinished clips are selected by default; approved clips
can be selected explicitly for regeneration. The saved run advances one clip at
a time, skips approved clips with a video unless they were reset for the run,
and can be stopped after the current job. The UI shows starting, rendering, and
stopping states; a project has at most one active render. See
`src/app/api/story-runs/route.ts` and `src/components/studio.tsx` for the current
guards and recovery flow.

Clip sequence cards and clip details use the generated video's first frame as
their thumbnail when a playable video exists. Draft clips without a video show
an empty placeholder. The temporary fast Draft profile is **0.08 MP and 10
steps** (`src/lib/render-workflow.ts`); these are render settings, not a promise
of equivalent visual or audio quality. Generated clip media is delivered to the
private `videos/` prefix of the `clipweave-cloudflare-r2-bucket` R2 bucket. The
RunPod worker separately synchronizes chain motion context through its
`motion-context/` prefix. The app checks ownership before signing playback URLs.
Earlier validated clips form the reusable
prefix when regenerating a later continuation, provided their context remains
available. A scene cut starts a separate chain.

**Vast.ai is exploratory, not an application integration.** A read-only account
query on 2026-09-23 found no deployed Vast serverless endpoint or workers and a
$0 account balance. Marketplace searches returned 89 verified, rentable offers
meeting a preliminary one-GPU filter (24 GB VRAM, 32 GB RAM, 100 GB storage,
99% reliability, 300 Mbps download); 16 were data-center offers. These are
volatile candidate listings, not provisioned workers or validated MiniMax
hosts. For example, an RTX 3090 was listed at $0.267/hour and an RTX 4090 at
$0.485/hour with 100 GB storage priced in. Hosts set their own rates; compare
completed-video cost after a workflow benchmark, including bandwidth, cold
starts, model downloads, and storage. The implemented worker path remains
RunPod with its model volume and R2 continuity context.

## Latest implementation checkpoint — 2026-09-21

The restored frontend is pinned to commit `dd76293`. Render completion records
execution time in `runtime_ms` and keeps worker timing metadata with the job.
The worker build reports queue-plus-cold-boot and execution timing to the
completion callback.

On narrow screens, the clip sequence becomes sticky while editing and smoothly
scales from full size to 50% over 132 px of scrolling. Its visual width remains
edge-to-edge. Desktop and tablet retain the normal sequence sidebar.

Full-story automation and its database migration are not present in this
restored version.

## Latest documentation checkpoint — 2026-09-16

This Next.js application now owns the complete customer flow: original idea or
book-scene project creation, fixed project output settings, reference handling,
H3 planning/revision, chain-aware rendering/recovery, validated-chain merge
exports, and the owner-only `/admin` analytics dashboard.

**Correction to this section, same day.** The claim above — that Duration and
Render already stacked at desktop with the note beside the rows — was
inaccurate: the rule meant to do that lived only inside a `max-width: 720px`
mobile query and never applied at desktop widths, so desktop kept rendering the
two settings side by side. Fixed by deleting the desktop-only treatment
entirely and reusing mobile's already-working rules (55px label column, a
160px column shared by the select and its lock icon) unscoped, so desktop and
mobile now render identically rather than approximately alike. The contextual
note is hidden at every width, not shown beside the rows on desktop as
previously described. The same unification was applied to the validated-clip
footer's **Regenerate from here** / **Next clip** buttons, which now stack full
width with the note above them at every viewport too.

One real CSS bug surfaced while fixing this, worth remembering for this file:
`.editor-footer > div { display: flex; flex-direction: column; }` matches
`.editor-footer-actions` as well, since it's a direct child `<div>`, and a
class-plus-element selector outranks a single-class selector regardless of
which rule appears later in the file. The intended `.editor-footer-actions`
grid rule was silently losing to it. Fixed by scoping the rule as
`.editor-footer .editor-footer-actions` to raise its specificity. Verified live
by measuring rendered element positions (`getBoundingClientRect`), not just by
eye — both settings rows share identical column widths, the lock icon renders
at its real 28px size instead of being compressed, and the two footer buttons
are equal width with no overlap. This is a layout-only change: it does not
change clip duration, render-profile locks, or the first-clip-in-chain
inheritance rule — a validated clip's settings lock because it is validated,
independent of its position in a chain. TypeScript, targeted ESLint and live
CSS layout checks passed; no paid provider request was needed.

Also confirmed again this session: an F5 keypress sent to the browser pane does
not reliably reload this app. Use a full navigation instead when verifying a
CSS or asset change — this cost real time twice in this same session before
being remembered.

The shared generated logo in `public/brand/clipweave-mark.png` is used in the
landing header/footer, policy header, Studio sidebar and browser icon metadata.
The analytics migration is applied; `SUPABASE_SERVICE_KEY` and compatible
`SUPABASE_SERVICE_ROLE_KEY` are server-only credentials. Cost estimates require
configured rates and are never presented as reconciled net profit.

## Later the same day — regenerate feedback, disabled-button explanations, live @mention preview

**Regenerate confirmation now shows progress.** "Make new version" on the
regenerate-chain dialog previously gave no feedback while the API call and
project reload were in flight. Added a `regenerating` state: the confirm
button swaps to the same spinning `LoaderCircle` used elsewhere in the app and
its label changes to "Making new version…"; both dialog buttons disable and
the dialog can't be dismissed mid-flight, since closing it while the server
archives videos and resets clip rows would be confusing. Cleared in a
`finally` so it resets on both success and failure.

**Every reason Generate/Validate can be disabled is now explained, not
silent.** The Generate button has eight distinct disable conditions
(rendering, unresolved suggested references, sample project, an earlier clip
in the chain not ready, no compiled prompt, a pending description edit, a
pending change request, stale continuity); only one of them ever had
explanatory text. A real user hit this: a clip showed "Revision pending" with
Generate greyed out and the note above it reading "Your story. Your creative
direction." — no connection between the two. Added `generateBlockReason` and a
separately-scoped `validateBlockReason` (the Validate button never depended on
suggestedReferences/technicalPrompt/sample, so it needed its own reason rather
than reusing the broader one) computed once and shared between the note text
and the button's own click handling, so the two can never disagree.

Blocked reasons now render in red (`#8f3429`, the app's existing danger color,
not a new one) via a `.warning` class, and clicking a disabled button shakes
that note text — implemented by dropping the native `disabled` attribute in
favor of `aria-disabled` plus a manual click guard, since a genuinely
`disabled` button never fires `onClick` at all and couldn't be clicked to
shake in the first place. `button[aria-disabled="true"]` was given the same
dimmed/`cursor: not-allowed` styling `button:disabled` already had, since
`aria-disabled` alone doesn't get any default browser styling — missing this
would have made blocked buttons look enabled while silently doing nothing on
click. Verified live: red color measured as exact `rgb(143, 52, 41)`, the
shake class is added on click and removed via `onAnimationEnd` so it can
re-trigger, and the "ready" state still measures `aria-disabled="false"` with
full opacity.

**Live @mention preview in the description textarea.** Typing `@Tortoise` (a
name matching an account reference) now highlights it green with a small
thumbnail; an unmatched name like `@NotARealName` highlights red — live, while
still typing, not just in the read-only view. A plain `<textarea>` cannot
style substrings of its own content, so this is the standard mirror-overlay
technique: an invisible-text `<div>` (`MentionOverlay` in `ui.tsx`, sharing the
same mention regex `Mentions` already used so the two can never disagree on
what counts as a match) sits behind the textarea, which becomes
background-transparent so the overlay's colored spans show through. Manual
`resize` was moved from the textarea to its wrapper (CSS `resize` works on any
element with non-visible `overflow`, not just textareas) so the overlay can
just fill `inset: 0` of that wrapper and stay correct after a manual resize
with no JS needed to keep it in sync.

The one real constraint of this technique: every character in the overlay
must line up with the real textarea underneath it, or the highlight lands on
the wrong word. An inline thumbnail image breaks that immediately, since it
consumes width the textarea's own line-wrapping doesn't know about — confirmed
live: with a `right: calc(100% + 4px)` thumbnail placement, a mention
partway through a line (`"...as @Lion closes..."`) rendered the thumbnail
directly on top of the preceding word "as". Any horizontal placement has this
problem. Fixed by floating the thumbnail **above** the mention instead
(`bottom: 100%`) — vertical position never affects line-wrapping, so it's safe
from the alignment risk entirely, at the cost of a small, currently unverified
risk of overlapping the line above it for a mention that isn't on the
textarea's first line. Alignment itself was verified live before this last
fix: textarea and overlay boxes measured pixel-identical, and `scrollHeight`
matched exactly across 12 wrapped lines with two mentions each. **The
vertical-placement fix has not yet been re-verified live** — it was applied
and passed TypeScript/ESLint, but the browser check was interrupted before
confirming the multi-line collision case visually.

This overlay is decorative only (`pointer-events: none`): mentions are not
clickable while editing, unlike the read-only view where clicking one opens
its reference preview. Making them clickable here would need a contenteditable
editor instead of a textarea, with its own known complications (cursor
position, paste handling, undo/redo) — not attempted.

All of the above: TypeScript and targeted ESLint passed. Not yet committed.

## Later the same day — Creem removed, Korapay added

**Creem is deleted, not just deprioritized.** `src/app/api/payments/creem/`
(both the checkout and webhook routes) is gone, along with the `checkoutCreem`
function and its button in `WalletDialog` (`src/components/studio.tsx`).

**Korapay Standard Checkout replaces it.** Unlike Creem's server-created
checkout session, Korapay's flow is client-initiated: the wallet dialog loads
Korapay's own script (`loadKorapayScript()`, a module-level cached promise) and
calls `window.Korapay.initialize()` in the browser. The new routes are:

- `src/app/api/payments/korapay/route.ts` — validates the requested USD amount
  (same $5–$1000 bounds Creem used), converts it to NGN using a required
  `KORAPAY_NGN_PER_USD` env var (no default — a wrong guessed rate would
  silently over/under-charge every customer, so the route refuses to start a
  checkout without one), inserts a pending `comfyTR_payment_transactions` row
  recording both the USD `amount_cents` and the actual `paid_currency`/
  `paid_amount` (`NGN`, the converted figure) the customer will be charged,
  and returns the reference/amount/public key for the client SDK.
- `src/app/api/payments/korapay/webhook/route.ts` — verifies Korapay's
  `x-korapay-signature` header as HMAC-SHA256 over the `data` object only (not
  the whole payload, unlike Creem's whole-body HMAC), then credits the wallet
  via a new `comfyTR_credit_payment(uuid, text, jsonb)` overload that first
  stores the raw payload in a new `provider_metadata` jsonb column. This exists
  because Korapay reports NGN while the wallet stores USD cents — there's no
  matching currency to cross-check an exact amount against, so the signature
  plus a not-already-successful check plus the unique per-transaction
  reference are what make crediting trustworthy instead.
- `src/lib/korapay.d.ts` types the `window.Korapay` global Korapay's script
  injects at runtime.

Migration
[20260916000001_comfyTR_korapay_payments.sql](../supabase/migrations/20260916000001_comfyTR_korapay_payments.sql)
adds `korapay` to the provider check constraint, adds `provider_metadata`, and
adds the 3-arg `comfyTR_credit_payment` overload — **written but not yet
applied** to the linked database (`supabase db push --linked` not run). No
`KORAPAY_PUBLIC_KEY`/`KORAPAY_SECRET_KEY`/`KORAPAY_NGN_PER_USD` exist in any
env file yet, so none of this can be tested live.

**Amount-unit assumption, flagged not confirmed.** Korapay's docs never state
outright whether Standard Checkout amounts are kobo or major units; cross-
referencing several of their own example payloads (pre-auth/capture/void/
refund, values like `"10.00"` and `"3"`) points to major units (whole Naira
with decimals), and the code assumes that. **Verify against one real sandbox
charge before going live** — a wrong assumption here is a 100x billing bug in
either direction.

**Confirmed from Korapay's docs, not built.** Korapay separately supports (1)
**USD collection via Virtual Bank Accounts** — a dedicated account number per
customer that they transfer into — and (2) **USDT/USDC stablecoin collection**
via a Customer Wallet API across SOL/ETH/TRX networks (settlement currency for
that path wasn't stated in what was fetched). Neither is implemented; both are
a different integration surface (account/wallet creation APIs, not the
Standard Checkout script) than what's built here.

**Open pricing-model question, not yet decided or implemented.** Switching the
wallet from USD-cents to a "1 NGN = 1 token" model — every currency converts
to NGN, tokens credit 1:1 with NGN — was raised as a simplification (it would
remove the current double conversion where a USD amount is converted to NGN
for the Korapay charge, then credited back as USD cents). It's a genuine
schema change: `comfyTR_wallets.currency` is hard-constrained to `'USD'`
today. Not implemented pending the business decision.

Verified so far: lint clean; `tsc --noEmit` clean once excluding one stale
`.next/types/validator.ts` entry that still referenced the deleted Creem route
files (a build artifact, not a real error — resolves on the next full build).
Not yet committed; no live Korapay checkout has been exercised.

## Later still — owner-switchable test/live Korapay mode

Env vars are now split into `KORAPAY_PUBLIC_KEY_TEST`/`KORAPAY_SECRET_KEY_TEST`
and `KORAPAY_PUBLIC_KEY_LIVE`/`KORAPAY_SECRET_KEY_LIVE` instead of one pair.
Which pair is active is **not** an env var — it's a database row
(`comfyTR_payment_settings.korapay_mode`, migration
[20260916000002_comfyTR_payment_mode.sql](../supabase/migrations/20260916000002_comfyTR_payment_mode.sql),
also unapplied) so the owner can flip it from `/admin` without a redeploy. The
`/admin` dashboard (`src/components/admin-dashboard.tsx`) has a "Korapay
checkout mode" toggle gated by the same owner-email check as the rest of
`/admin`, backed by `GET`/`POST /api/admin/payment-mode`; switching to live
requires an in-page confirmation since it means real charges. `src/lib/server/
korapay-config.ts` centralizes reading the current mode and resolving it to a
key pair.

Each `comfyTR_payment_transactions` row now also records its own
`payment_mode` at checkout time. The webhook looks this up **per transaction**
and verifies with that mode's secret, not whatever the toggle currently says —
otherwise flipping the toggle between a customer's checkout and Korapay's
webhook call would break signature verification for transactions already in
flight.

**Both Korapay migrations are now applied** to the linked database
(`20260916000001_comfyTR_korapay_payments.sql` and
`20260916000002_comfyTR_payment_mode.sql`), confirmed via
`supabase migration list --linked` showing both present remotely.

**Real bug found and fixed while verifying this.** Attempting checkout before
the second migration was applied returned a generic "Checkout could not be
started." with no indication why. Cause: `admin.from(...).insert()` and
`getKorapayMode()`'s `.select()` throw a Supabase `PostgrestError` on failure,
which is a plain object, not a JavaScript `Error` — so the route's
`error instanceof Error ? error.message : "..."` check silently missed it and
always fell back to the generic message, exactly when `comfyTR_payment_settings`
didn't exist yet. Fixed with an `errorMessage()` helper in
`src/app/api/payments/korapay/route.ts` that also reads a plain object's
`.message` field, so a real database error now surfaces instead of being
swallowed.

**Still blocking a real checkout:** no `KORAPAY_PUBLIC_KEY_TEST/LIVE`,
`KORAPAY_SECRET_KEY_TEST/LIVE`, or `KORAPAY_NGN_PER_USD` exist in any env file
yet. With the fixed error surfacing, attempting checkout now should return
"Korapay test checkout is not configured yet." instead of the old generic
message, once those are added it should proceed to the sandbox modal.

## Later still — dynamic NGN/USD rate instead of a static one

The real blocker turned out to be the static rate itself: `KORAPAY_NGN_PER_USD`
was still the literal placeholder text `your_chosen_rate` from the README
template, so `Number(...)` produced `NaN` and checkout refused to start — this
is exactly the "refuse rather than guess" behavior working as designed, just
against an unfilled placeholder rather than a real misconfiguration.

Per request, the static rate is now replaced entirely with a live one, cached
in memory for one hour to avoid a network call on every checkout. If the feed
is unreachable, checkout fails closed with "Live exchange rate is
unavailable" instead of guessing a rate — consistent with the existing
"never silently default a money-affecting rate" rule in this codebase.
`KORAPAY_NGN_PER_USD` is retired.

**Later still — source swap and margin removed.** The live feed
(`src/lib/server/exchange-rate.ts`) switched from a generic global rate
(`open.er-api.com`, daily-refreshed) to two Nigeria-specific sources: primary
is **abokidollar.com's Black Market Sell Rate** (confirmed callable
server-side with a plain unauthenticated GET, no bot protection — closest to
what a business actually pays for dollars in Nigeria; its own "CBN" rows
showed an inconsistent buy/sell spread, so only the Black Market row is
used), falling back to the **Nigeria Customs Service's** officially gazetted
rate only if Aboki is unreachable (Customs updates on its own multi-week
schedule — confirmed live via `effectiveDate` lagging the requested date by
over three weeks — which is why it's the fallback, not the primary). Western
Union's own rate-quote endpoint was checked and explicitly rejected: it's a
session-bound API behind Akamai bot-detection cookies (`bm_sz`, `ak_bmsc`,
`_abck`), not a public feed, and calling it server-side would mean
deliberately bypassing that protection.

The flat `KORAPAY_NGN_MARGIN` (₦300) has since been removed entirely per
request — checkout now charges the live rate with no markup on top. The $5
minimum / $1000 maximum wallet-credit bounds are still enforced by converting
at the live rate (a detour through a flat ₦500, then ₦5000, NGN-only minimum
was tried and reverted back to the live-rate-derived $5 floor, since a flat
NGN number drifts out of sync with the rate over time).

**Tokens.** The top-up preview now also shows a customer-facing token count,
defined as `converted dollars × 10` — a fixed 1-token-=-$0.10 relabeling of
the same USD-cent wallet credit already stored, not a new ledger unit, column,
or RPC change. It's shown only in the wallet dialog's live preview; the
"Available credit" balance elsewhere still reads in dollars.


## Current product state — 2026-09-13

The frontend is the complete ClipWeave web application and server-side prompt
backend. It serves the landing page, policy pages, Studio, account reference
library, authenticated project routes and the owner-only analytics dashboard.

- Direct routes are `/studio/projects/PROJECT_ID?tab=story|references|clips`,
  `/studio/library` and `/admin`. Legacy hashes migrate to the route model.
- Project quality/frame settings are immutable after clips exist; unresolved
  suggested references block a render until the user links an image or dismisses
  the suggestion.
- Render recovery, validated chain locks and the private CPU FFmpeg merge are
  implemented. Merge exports are re-signed when a project is reopened.
- The shared generated logo at
  [public/brand/clipweave-mark.png](public/brand/clipweave-mark.png) appears in
  public navigation/footer, policy headers, the Studio sidebar and favicon/apple
  metadata. It uses Next Image with fixed dimensions to avoid layout shift.
- Admin usage writes use server-only `SUPABASE_SERVICE_KEY` (or the compatible
  `SUPABASE_SERVICE_ROLE_KEY`). Set OpenAI and RunPod rate variables described
  in [ADMIN_ANALYTICS.md](docs/ADMIN_ANALYTICS.md) before interpreting estimates.

Verification for this checkpoint: 39 unit tests, TypeScript and targeted ESLint
passed; the logo loaded on live local landing, policy and Studio pages without
browser errors or mobile overflow. No new paid OpenAI or RunPod generation was
submitted for these checks.


This folder contains both the customer frontend and the server-side AI prompt
backend. It uses Next.js 16, React 19, TypeScript, Supabase, OpenAI, Zod and Lucide.
See the [root README](../README.md) for overall status and [UI_PLAN.md](UI_PLAN.md)
for the interface design.

## Status

### Owner analytics - 2026-09-13

Added `/admin`: owner-only user rankings, generation history, provider cost
estimates, reliability, deposits and partial contribution. See
[admin setup and accounting limitations](docs/ADMIN_ANALYTICS.md) for the
required migration, server-only usage key and configurable pricing. True net
profit is not claimed while expenses are missing. The analytics migration was
applied to the linked Supabase project on 2026-09-13.

### Latest local changes — 2026-09-12

Historical push statements below do not include a verified deployment of these
latest working-tree changes.

- Direct project routes: `/studio/projects/[projectId]?tab=story|references|clips`;
  `/studio/library` for account references. Legacy hash bookmarks migrate.
  `loadProjectSummaries` loads sidebar metadata; `loadAccountProject` scopes full
  clip/reference/history reads to the selected project.
- Quality/ratio settings and suggested-reference linking are implemented and
  persisted. Unresolved suggested references block render submission.
- Clip cards display a spinner with **Generating** while preparing, queued, or
  running. Green wrappers apply only to connected sequences. Desktop internal
  gaps are 4px; mobile retains 8px touch spacing.
- Validation awaits persistence before success. Continuation prerequisites are
  checked within the current chain. Accepted-job acknowledgement retries never
  submit a second GPU job; GET status reads retry transient failures.
- **Merge videos** is available when every clip is validated and has a stored
  video. `POST /api/projects/merge` accepts `{ projectId }`; authenticated
  `GET /api/projects/merge?projectId=...` restores an existing export. The server
  selects only the final cumulative video of each chain and joins them with
  `ffmpeg-static` on CPU. No RunPod generation is submitted for this merge.
- Exports are private MP4s in R2 at
  `videos/USER_ID/PROJECT_ID/exports/SOURCE_HASH.mp4`, with one-hour signed preview and
  download URLs. Inputs are limited to 512 MB; the route requests a 300-second
  execution limit. Production hosting limits and binary packaging need a deployed
  smoke test.

The local four-clip fixture survived reload with all validations and seven
references. Its merged video played at 19.783 seconds, 608×352, without a media
error. The coordinating merge task reported 34 tests, targeted ESLint, and build
passing; the subsequent grouping change passed targeted ESLint. Ordinary paid
customer settlement and production deployment were not tested in this run.

Latest live verification: [2026-09-12 E2E retest](docs/e2e/2026-09-12-live-retest.md).
See that report for real GPU execution/playback evidence and unresolved checks;
historical build and deployment statements below are not a fresh E2E pass.

Both this repo and `workers/video-render/` are pushed to `origin/main` as of
`bb21cfc` (frontend) — see the root README's checkpoint sections for the full
account of what changed and how it was verified. If this deploys to Vercel,
confirm `RUNPOD_S3_VOLUME_ID` and `RUNPOD_S3_REGION` are set there alongside
the existing `RUNPOD_S3_STORAGE_*` credentials before trusting render recovery
in production — it works locally, but has not been checked against the
production environment.

Local development for iterating on this repo: run
`npm run dev -- --hostname 127.0.0.1 --port 3000`, open
`http://localhost:3000/studio`. Localhost needs its own login and an allowed
Supabase redirect to `http://localhost:3000/studio`. It connects to the
configured remote Supabase, OpenAI and RunPod services — writes are real and
inference is billable; no mock render exists.

## Current state

### Project creation and references

New projects accept a book scene or an original idea, plus quality and
device/frame size. These settings remain editable on the Story tab until clips
exist; afterward the UI and database trigger lock them. Every render reads the
saved settings on the server. Existing projects default to Draft.

| Quality | Landscape / desktop (16:9) | Portrait / phone (9:16) | Square (1:1) |
| --- | --- | --- | --- |
| Draft | 608 x 352 | 352 x 608 | 448 x 448 |
| Standard | 960 x 544 | 544 x 960 | 704 x 704 |
| High | 1280 x 736 | 736 x 1280 | 960 x 960 |

These are model-aligned dimensions, not exact mathematical aspect ratios.
Quality changes resolution, not the four-step Turbo sampler. Standard/High GPU
output has not been verified live.

The director can suggest up to four missing image references per planned clip.
Each contains a name and description reused for the same subject across clips.
Linked images have a light green background and **Linked** checkmark; missing
suggestions use light red and **Image needed**. Labels supplement the colours.

- **Upload image** pre-fills the suggested name/description and adds the image to
  the account library and project.
- **Choose from library** links a real image across affected draft clips.
- **Remove** dismisses the matching suggestion across draft clips. Subjects remain
  described in words; suggestions never receive a `<Picture N>` binding.
- Linking marks affected prompts stale and adds a compilation request identifying
  the subject/image mapping. Recompile before generating. Validated clips remain
  unchanged; the nine-image project/clip limits still apply.
- Revisions preserve only remaining suggestions. Both client and render API
  reject unresolved suggestions before video generation.

`directorResponseSchema` requires the suggestion array for strict structured
output. The stored-data parser accepts older clips without that field.

### Project links and loading

`/studio` lists projects. Sidebar/cards link to
`/studio/projects/PROJECT_ID?tab=story|references|clips`; `/studio/library` opens
the account library. Bookmarks, new tabs, direct reload, and Back/Forward work.
Legacy `#/project/ID/TAB` links migrate to the new URL.

`loadProjectSummaries` reads only ID, title, cover, ratio, and update time.
`loadAccountProject(client, ownerId, projectId)` loads the selected project,
its clips, reference links and those clips' prompt versions, renewing signed
video URLs. The reference library refreshes on project entry; active-job recovery
is scoped to that project. Summaries never enter autosave as full projects.
Newly created selected projects are saved through the save queue before they
are shown. Existing projects load on entry or retry only; autosave does not
trigger a follow-up detail load.
Request cleanup ignores late responses after navigation.

Loading, sign-in, unavailable-project and retry states cover direct visits.
A URL does not grant access: owner filters and database RLS still apply.
Google sign-in preserves the current studio path; configure Supabase's redirect
allow list for deployed studio/project paths and localhost.

### Final video export

Once all clips are validated and have permanent video paths, **Merge videos**
is enabled above the clip sequence. Progress is followed by a preview and
**Download merged video**. Reopening the project retrieves the stored export.
Adding clips changes the export signature so an older film is not offered as
the current result. Errors are shown for retry; source clips remain locked.

The authenticated merge API checks project ownership and validation, orders clips
by position, and selects the last cumulative video from each chain. Concatenating
every preview would duplicate continuation footage. FFmpeg stream-copies video
and audio into MP4 without a new GPU render. Temporary files are cleaned up on
success or failure. The private export filename hashes the ordered source paths;
repeat requests reuse it. Preview/download URLs last one hour and renew on reload.

`npm install` or `npm ci` installs `ffmpeg-static`; its installation script must
run to obtain the platform binary. `next.config.ts` externalizes the package and
includes it in merge-route tracing. The host needs Node.js child-process support
and writable temporary storage; this is not an Edge route. Inputs are capped at
512 MiB, FFmpeg has a 180-second timeout, and the route declares 300 seconds.
Production memory, bundle and execution limits still require deployment QA.
Exports use existing storage policies, with no new table or service-role key.
This is separate from the older RunPod `input.merge` path.

| Implementation | Responsibility |
| --- | --- |
| [studio-forms.tsx](src/components/studio-forms.tsx) | Creation settings and pre-filled uploads |
| [studio-model.ts](src/lib/studio-model.ts) | Shared suggestion resolution |
| [studio-route.ts](src/lib/studio-route.ts) | URLs and legacy bookmark parsing |
| [project-store.ts](src/lib/project-store.ts) | Summaries, scoped loading, persistence |
| [project-merge.tsx](src/components/project-merge.tsx) | Merge progress, preview and download |
| [merge API](src/app/api/projects/merge/route.ts) | Ownership checks and private exports |
| [merge-plan.ts](src/lib/merge-plan.ts) | Final source selection per chain |
| [merge-video.ts](src/lib/server/merge-video.ts) | FFmpeg and temporary-file cleanup |

Migration
[20260912000004_comfyTR_project_quality_references.sql](../supabase/migrations/20260912000004_comfyTR_project_quality_references.sql)
was applied to the linked database this session. Deploy it with these frontend
changes; saves of the new fields fail without it.

Projects, scene input, image-library/account forms and the clip editor are built.
Luna planning and prompt-editing requests are wired to `POST /api/director` with the
uploaded H3 Director skill. A live plan-and-revision request passed on 2026-09-10.

The public ClipWeave launch page is at `/`; the creator workspace is at `/studio`.
It launches on October 5, 2026. The landing hero states the temporary waitlist
offer: approximately ₦100 for a 10-second clip (about 50% off) through November
1, 2026.
Visitors can create an account or sign in from the navigation, hero and footer.
The shared auth dialog supports Google OAuth plus email/password signup with a
name, password confirmation and visibility controls. Confirmed sessions continue
to `/studio`; the waitlist remains a separate early-access registration.
The landing page presents sequential clip validation as a core benefit: creators
verify each clip before continuing so its approved ending guides the next scene.
Supabase stores the waitlist, account reference library, projects, clips, project
reference selections, prompt history, render jobs and generated-video metadata.
`POST /api/renders` submits an authenticated API-format workflow to RunPod and
`GET /api/renders?jobId=...` polls it, copies the completed video into permanent
project storage, attaches it to its clip and marks that clip ready for validation.
The Generate button assembles the H3 Extender workflow, uploads the current clip's
ordered references, submits the job and polls every five seconds. It shows preparation,
queue and generation states before enabling video validation. **Verified live on
2026-09-12 for a two-chain, three-clip sequence**, which then played back from
the private bucket through signed URLs. In the sample project, reference stills
and the sample validated clip remain examples rather than generated videos.

Clips are chained into scenes rather than one project-long take. A clip either
continues the previous one (`continuesPrevious`, defaulting true) or cuts to a
new chain; the director decides this per clip from the story, the customer can
override it, and each chain gets its own `cache_namespace`
(`user:project:chainIndex`) and its own motion context. Only a clip's own chain
is sent to the Extender, so an earlier scene never leaks into a cut. Final
Decode returns the **cumulative video for that chain**, not the newest clip
alone — a two-clip chain's stored video contains both clips, but a fresh cut
is exactly the length of that one clip. Validation, likewise, only waits on
earlier clips in the same chain: a cut scene can be approved independently of
the scene before it.

A render survives a reload or a closed tab. Polling is what copies the finished
video out of RunPod, so on load the app finds any of the user's renders still
in flight and re-attaches to them, and re-reads the session on every poll pass
rather than capturing it once. If RunPod's own job record has already expired
by the time anyone polls it — its result is only queryable for roughly 30
minutes after completion — the video still exists on the Network Volume as an
ordinary side effect of the Extender's cache, and the server reads it from
there directly over signed S3 requests, no RunPod job or GPU charge involved,
for a single-clip chain. A chain with more than one clip needs its segments
joined through the existing recovery path, so that case asks a RunPod
worker to do the join instead. A clip being generated pulses in the sequence
and its Generate button, so an in-flight render is visible without opening it.

The studio includes a prepaid USD wallet. Flutterwave (NGN card) top-ups start
at $2; Creem has been removed. A render reserves $0.59, then settles the RunPod
runtime at the configured hourly rate plus a $0.30 margin. Submission,
generation and video-ingestion failures refund the reservation automatically.

## Legal identity

ClipWeave is a product operated by **DTECH SOFTWARE LAB ENTERPRISE**, a business
registered in Nigeria. Customer-facing pages and payment surfaces must preserve
this relationship: ClipWeave is the product brand, while DTECH SOFTWARE LAB
ENTERPRISE is the legal business receiving payment and providing the service.
ClipWeave wallet credit is non-transferable, cannot be withdrawn as cash and may
only be used for ClipWeave services.

## Setup

Use Node.js 22.18 or newer. Run commands from this folder:

```powershell
npm install
```

Create `.env` for a fresh checkout, or preserve the existing configuration:

```dotenv
NEXT_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLIC_KEY
CHATGPT_KEY=YOUR_OPENAI_API_KEY
RUNPOD_ENDPOINT_API_KEY=YOUR_RUNPOD_API_KEY
RUNPOD_ENDPOINT_ID=nqpfrj6twlaz5h
RUNPOD_S3_STORAGE_ACCESS_KEY=YOUR_RUNPOD_S3_ACCESS_KEY
RUNPOD_S3_STORAGE_API_KEY=YOUR_RUNPOD_S3_SECRET_KEY
RUNPOD_S3_VOLUME_ID=0oaqjjkos5
RUNPOD_S3_REGION=EU-RO-1
SUPABASE_SERVICE_KEY=YOUR_SERVER_ONLY_SERVICE_KEY
KORAPAY_PUBLIC_KEY_TEST=YOUR_KORAPAY_TEST_PUBLIC_KEY
KORAPAY_SECRET_KEY_TEST=YOUR_KORAPAY_TEST_SECRET_KEY
KORAPAY_PUBLIC_KEY_LIVE=YOUR_KORAPAY_LIVE_PUBLIC_KEY
KORAPAY_SECRET_KEY_LIVE=YOUR_KORAPAY_LIVE_SECRET_KEY
FLUTTERWAVE_PUBLIC_KEY_TEST=YOUR_FLUTTERWAVE_TEST_PUBLIC_KEY
FLUTTERWAVE_SECRET_KEY_TEST=YOUR_FLUTTERWAVE_TEST_SECRET_KEY
FLUTTERWAVE_ENCRYPTION_KEY_TEST=YOUR_FLUTTERWAVE_TEST_ENCRYPTION_KEY
FLUTTERWAVE_WEBHOOK_SECRET_HASH_TEST=YOUR_FLUTTERWAVE_TEST_WEBHOOK_SECRET_HASH
FLUTTERWAVE_PUBLIC_KEY_LIVE=YOUR_FLUTTERWAVE_LIVE_PUBLIC_KEY
FLUTTERWAVE_SECRET_KEY_LIVE=YOUR_FLUTTERWAVE_LIVE_SECRET_KEY
FLUTTERWAVE_ENCRYPTION_KEY_LIVE=YOUR_FLUTTERWAVE_LIVE_ENCRYPTION_KEY
FLUTTERWAVE_WEBHOOK_SECRET_HASH_LIVE=YOUR_FLUTTERWAVE_LIVE_WEBHOOK_SECRET_HASH
RUNPOD_GPU_RATE_CENTS_PER_HOUR=58
CLIPWEAVE_MARGIN_CENTS=30
```

Only the Supabase URL/publishable key are browser configuration. `CHATGPT_KEY`,
`RUNPOD_ENDPOINT_API_KEY` and the `RUNPOD_S3_*` credentials remain server-side —
the latter let the render route read a chain's video directly off the Network
Volume when a job's own status has expired, over the same S3-compatible API
`workers/video-render` uses, via `src/lib/server/runpod-volume.ts`. All `.env*`
files are ignored; never expose a service-role, AI, RunPod or RunPod S3 key
through a `NEXT_PUBLIC_` variable. Next.js loads
`.env.local` ahead of `.env`.

```powershell
npm run skill:upload
npm run dev
```

Open [localhost:3000](http://localhost:3000). The existing skill was successfully
uploaded and its ID/version saved to ignored `.env.local`. The upload script exits
without creating another skill when `OPENAI_DIRECTOR_SKILL_ID` is already set.
Restart the server after environment changes.
Configure Korapay's webhook as
`https://clip-weave-omega.vercel.app/api/payments/korapay/webhook` in the
Korapay dashboard (the old Creem webhook URL is no longer used).

Flutterwave uses the same owner-controlled test/live mode. It resolves all
three `FLUTTERWAVE_*_TEST` variables in test mode and all three
`FLUTTERWAVE_*_LIVE` variables in live mode. Configure Flutterwave's redirect
URL as `https://YOUR_DOMAIN/api/payments/flutterwave/complete`.
Configure its webhook URL as `https://YOUR_DOMAIN/api/payments/flutterwave/webhook`
and use the matching `FLUTTERWAVE_WEBHOOK_SECRET_HASH_TEST` or
`FLUTTERWAVE_WEBHOOK_SECRET_HASH_LIVE` value as the dashboard secret hash.

Enable Email and Google under Supabase Authentication providers. Add the deployed
`https://YOUR_DOMAIN/studio` URL to the Supabase redirect allow list so Google
OAuth can return users to the creator workspace; localhost is used during development.

## Where prompts are edited

## Unified project creation

The Create project dialog merges the three creator-facing starts—**Book scene**,
**Original idea**, and **Narration**—into one flow. Each choice supplies its own
prompt label and guidance while sharing frame shape, quality, generation speed,
subtitle, and save behavior. See [docs/project-creation/README.md](docs/project-creation/README.md)
for the storage compatibility mapping and extension rules.

### Customer controls

Open **Project → Clips**:

- **Edit description → Update prompt** sends the readable edit for AI compilation.
- **What would you like to change?** accepts a brief instruction; its arrow submits it.
- **Compile/Recompile prompt** compiles the current description and any pending changes.

The backend returns a synchronized description and technical H3 prompt. Successful
revisions retain the previous compiled version in Supabase history and flag later draft
clips for continuity review. Failed requests preserve pending edits. Validated clips
have no editing controls. Validation requires every earlier clip **in the same
chain** to be validated first — a clip that cuts to a new scene starts a fresh
chain, so validating it does not depend on an earlier scene, and validating it
leaves only that chain's own prefix read-only. Supabase enforces the same
chain-scoped immutable-prefix rule.

Choose **Create clip plan** on the Story tab for an empty project. Existing clips
are revised individually. Only image references are supported; picture numbers map
to each clip's ordered reference IDs. The customer editor hides technical prompts,
but downloaded draft backups include them and their history.

### Developer files

| File                                                                                                                     | Edit here for                                                                   |
| ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| [src/lib/server/director.ts](src/lib/server/director.ts)                                                                 | Developer instructions, model settings, OpenAI call and hosted skill attachment |
| [skills/minimax-h3-extender-sequential-director/SKILL.md](skills/minimax-h3-extender-sequential-director/SKILL.md)       | H3 directing rules                                                              |
| [skills/minimax-h3-extender-sequential-director/references/](skills/minimax-h3-extender-sequential-director/references/) | Base, full-reference and Extender continuity guides                             |
| [src/lib/director-contract.ts](src/lib/director-contract.ts)                                                             | Request/output schemas, section-order and reference validation                  |
| [src/app/api/director/route.ts](src/app/api/director/route.ts)                                                           | Endpoint auth, limits and errors                                                |
| [src/components/studio.tsx](src/components/studio.tsx)                                                                   | Prompt editor, API submission and Supabase persistence                          |
| [src/app/page.tsx](src/app/page.tsx)                                                                                     | ClipWeave launch page                                                           |
| [src/components/waitlist.tsx](src/components/waitlist.tsx)                                                               | Waitlist registration and masked queue                                          |
| [src/lib/studio-model.ts](src/lib/studio-model.ts)                                                                       | Revision history, chain assignment (`chainIndexes`/`chainMembers`) and chain-scoped clip locking |
| [src/lib/render-workflow.ts](src/lib/render-workflow.ts)                                                                 | Workflow assembly, scoped to the target clip's own chain                        |
| [src/app/api/renders/route.ts](src/app/api/renders/route.ts)                                                            | Render submission, chain-namespace derivation, status polling and recovery      |
| [src/lib/server/runpod-volume.ts](src/lib/server/runpod-volume.ts)                                                       | Direct S3-signed reads of a chain's video off the Network Volume                |

Generated prompts live in project data, not in `director.ts` or `SKILL.md`.

## RunPod boundary

The deployed Queue endpoint is `my_extender_endpoint` with ID
`nqpfrj6twlaz5h`. Its asynchronous submission URL is
`https://api.runpod.ai/v2/nqpfrj6twlaz5h/run`, and job status is read from
`https://api.runpod.ai/v2/nqpfrj6twlaz5h/status/{job_id}`. Only a server route may
attach the bearer API key.

The render route derives the cache namespace from the verified Supabase user,
the owned project and the target clip's **chain**. The browser cannot choose it.

The separate worker image accepts a ComfyUI API workflow in `input.workflow` and
optional base64 reference images in `input.images`. It returns final MP4/MKV files
in `output.videos`. `src/lib/render-workflow.ts` builds that workflow with the
deployed model names, ordered image inputs, four-step Turbo LoRA settings and a
project-quality canvas (Draft defaults to about 0.2 MP) and only the validated prefix
plus current clip **within the target clip's own chain**, never an earlier
scene. Submission, polling and permanent result storage are implemented and
verified live.

Every request includes `input.cache_namespace`, `${user.id}:${project.id}:${chainIndex}`
— note the added chain index, absent before scene cuts existed. `chainIndex`
increments each time a clip does not continue the previous one; the server
derives it from stored clip order, never the browser. The same value is also
stored on the render job row, so recovery later does not have to recompute a
chain index that could have drifted if clips were reordered or removed since.
Keeping the value stable per chain lets later jobs in that chain reuse validated
clips; different chains, projects and users are isolated into different hashed
directories on the Network Volume.

`RUNPOD_ENDPOINT_API_KEY` remains in server environment variables. It must not
use a `NEXT_PUBLIC_` name or be sent to browser code. Worker setup and the request
contract, including the `merge` and `fetch` job types, are documented in
[VAST_SERVERLESS.md](../workers/video-render/VAST_SERVERLESS.md).

The live endpoint uses a GHCR image **pinned to a digest**, `EU-RO-1` and
Network Volume `0oaqjjkos5`, minimum workers `0`, maximum workers `3`, a
300-second idle timeout and a 30-minute job timeout. The digest pin exists
because the endpoint previously tracked the mutable `runpod-latest` tag: the
fleet ended up mixed mid-rollout, with old-image workers reporting empty model
lists while new-image workers succeeded on the identical job, so which worker
served a request decided whether it passed. Rolling out now means updating the
template (`runpodctl template update uoq6ryaqu6 --image <ref>`), not just
pushing to `main`.

**Recovering an expired render.** A generation job's own `/status` result is
only queryable for roughly 30 minutes after completion — verified live: a job
that had genuinely finished (`executionTime` set, a video in its output) later
404'd. The video survives that window regardless, since the Extender's disk
cache writes it to the volume as ordinary operation. On a 404, the render route
first tries reading the chain directly off the volume itself, over the S3-
compatible API (`src/lib/server/runpod-volume.ts`) — no RunPod job, no GPU
charge — which only works for a single-clip chain, since joining multiple
segments needs ffmpeg. A multi-clip chain instead asks the worker to do that
join via its `fetch` job type, verified live only for the single-segment case
so far.

The partial unique index on `comfyTR_render_jobs` permits only one active render per
project, while different projects may use the endpoint's workers concurrently.

Completed MP4/MKV/WebM/MOV results are copied from RunPod into the private
Cloudflare R2 bucket at `videos/<user>/<project>/<clip>/<asset>.<extension>`.
The app needs `CLOUDFLARE_S3_API_ENDPOINT`, `CLOUDFLARE_ACCESS_KEY_ID`,
`CLOUDFLARE_SECRET_ACCESS_KEY`, and `CLOUDFLARE_R2_BUCKET` server-side. Legacy
Supabase videos were retired on 2026-09-24: their clip pointers and asset rows
were cleared, their files removed, and the affected clips returned to Draft.
New renders and exports are written to R2. Publishing a replacement archives
the previous active asset record and atomically sets `comfyTR_clips.video_url` and
status `ready`. Account-scoped signed URLs provide one-hour previews. Archived objects are retained for safe recovery. Validation remains
disabled until the permanent URL is attached, and validated clips reject replacements.

## Updating the hosted skill

Editing local skill files does **not** update the uploaded skill automatically.
The current [upload script](scripts/upload-director-skill.mjs) creates a replacement
skill; it does not publish a new version of an existing skill ID.

For the supported replacement flow:

1. Edit the bundle under `skills/minimax-h3-extender-sequential-director/`.
2. Record the current skill ID/version if you need to roll back.
3. Remove `OPENAI_DIRECTOR_SKILL_ID` and `OPENAI_DIRECTOR_SKILL_VERSION` from local
   env configuration and unset any shell overrides for those variables.
4. Run `npm run skill:upload`. It uploads the local bundle and writes the replacement
   ID/version to `.env.local`. The previous hosted skill is not deleted.
5. Restart the server and, when API credits are available, run the live check below.

Changing the developer instructions in `src/lib/server/director.ts` requires no
skill upload. Deploy/restart the application as appropriate for the environment.

## API behavior and limits

`POST /api/director` accepts `action: "plan"` or `"revise"`, project context,
references and a `clipId` for revision. The server uses `CHATGPT_KEY` with
`gpt-5.6-luna`, high output verbosity with medium reasoning, standard mode, automatic reasoning
summary and `store: true`. It keeps the requested reasoning/source includes.

The pinned skill is attached through hosted shell with network access disabled.
Its version is serialized as a string for the installed SDK. Project context and
public reference images are sent to OpenAI; raw reasoning is not returned to the UI.

Limits: 12 clips, 9 selected project images, 50,000 story characters and a 500 KB
request. The account image library has no nine-image cap. The response must satisfy
the JSON/H3 contract; these checks do not validate execution on a ComfyUI worker.

Same-origin requests are required. Development on loopback permits guests;
production requires a verified Supabase bearer session. Throttling and overlapping
planning request prevention are per process. Authenticated clip revisions use
durable jobs, a database project lock, and a shared processing limit. Account
quotas and durable story-planning jobs remain future work.

## Other frontend features

- Projects: grid/list, search, draft/example filters and project creation.
- Story: TXT/Markdown import up to 2 MiB, mentions, aspect ratio and visual direction.
- References: account library, previews and public JPEG/PNG/WebP uploads up to 20 MiB.
- Account: Supabase email/password sign-in, registration and sign-out.
- Navigation: project URLs, legacy fragment migration, keyboard tabs, dialogs and responsive drawer.
- Clip sequence: a horizontally scrolling track on narrow layouts, a stacked
  sidebar on wide ones. Clips sharing a chain render inside one shared, tinted
  container — a gap between containers is a cut, one container holding several
  cards is a continuous run — computed at render time from `chainIndexes`, not
  stored separately. A clip being generated pulses in place.

The frontend uses `comfyTR_reference_images` and `comfytr-reference-images`.
Project reference selections sync to `comfyTR_project_references` by diff (only
changed ids are written), verified live after the autosave bug that used to
delete-and-reinsert the whole set was fixed. Uploads use immutable paths;
metadata failures after file upload are surfaced, and orphan cleanup remains
backend work. See [Supabase docs](../supabase/README.md).

Other implementation files: [studio-forms.tsx](src/components/studio-forms.tsx),
[ui.tsx](src/components/ui.tsx), [supabase.ts](src/lib/supabase.ts), and
[studio.css](src/app/studio.css). Geist fonts load from the pinned Next.js package.
Sample images use public Unsplash URLs with fallback UI.

## Verification

```powershell
npm run lint
npm test
npm run build
```

Latest recorded checks (2026-09-12): production build, targeted ESLint and 34 local
tests passed. Added tests cover reference resolution, strict response schema,
quality dimensions, URL parsing and project-scoped query selection, merge source
ordering, and a real FFmpeg audio/video concat/decode. A later export-signature
guard passed TypeScript. Historical earlier checks: 19 local tests passed. Tests
cover draft/validation guards, revision history, H3 contracts, chain assignment
and scoping (`tests/chains.test.mjs`), and a mocked provider request. Browser
checks covered planning, prompt revision, three live renders across two chains,
playback, validation locking, clip removal and the responsive clip track. The
built browser assets were checked for key exposure; `CHATGPT_KEY` was absent.
Authenticated upload of seven real images and persistence after reload passed
on 2026-09-11.

Note that the local tests do not cover persistence, auth lifecycle or the
render-recovery paths, which is where the worst bugs found so far lived: an
autosave that destroyed project references; effects keyed on the Supabase user
**object** rather than its id, which re-ran the project load on every token
refresh and discarded unsaved edits; and results only ingesting while a tab
kept polling, stranding a render that had already finished on RunPod. All are
fixed; none would have been caught by this suite. The direct-volume recovery
path was instead verified with a standalone script against the real volume —
see `frontend/src/lib/server/runpod-volume.ts`.

Optional live check, which makes real API requests:

```powershell
npm run test:director:live
```

It plans a short scene and revises it, saving `.director-smoke.json` only on success.
The artifact is ignored. The 2026-09-10 run produced one valid T2VA clip and a
changed revision using hosted skill version 1. The live check is separate from the
local test suite.

## Reproducing the end-to-end test

See the [Claude Code end-to-end runbook](docs/e2e/README.md) for exact setup,
fixture, reference paths, browser steps, acceptance checks and debugging entry points.
For continued-clip regeneration and motion-cache handling, see [the chain regeneration guide](docs/workspace/CHAIN_REGENERATION.md).
Latest checkpoint: all four clips in the chain fixture are validated, and its
19.783-second merged export is saved. Direct-project reload and browser Back were
verified. Preserve the existing four-by-five-second project (20 seconds).

## Platform voice catalogue

Owner-created platform voices are stored in Supabase (`comfyTR_platform_voices`) and their WAV previews remain in the private `comfytr-platform-voices` bucket. Each new voice receives concise tags generated from its description, such as accent, delivery, tone, and intended use. The admin voice library supports tag search, filtering, sorting, and private preview playback. Creators can use the same tags to find a ready platform voice while assigning it to a character.

## Vast cleanup scheduling — 2026-10-05

Supabase Cron in `general_db` now owns the active `clipweave-vast-cleanup`
job (`*/5 * * * *`). It uses `pg_cron` and `pg_net` to send a GET request to
`https://www.clipweave.xyz/api/cron/vast-cleanup`, with a 60-second HTTP timeout.
The schedule was verified active and a test request returned HTTP 200.

The route refunds abandoned queues after one hour, fails/refunds stalled jobs,
restarts waiting dispatch chains, and parks both Vast endpoints, then destroys their idle workers after
`VAST_COLD_WORKER_IDLE_MINUTES` (default 30 minutes). The five-minute interval
is the check frequency, not the worker idle threshold.

`vercel.json` is now `{}`: Vercel Hobby rejects cron schedules more frequent
than daily. The existing GitHub Actions workflow remains an hourly backstop
for Vast cleanup and the hourly video-cleanup sweep.

The live Supabase job currently sends no Authorization header; the route
accepts this while `CRON_SECRET` is unset. If enabling `CRON_SECRET`, configure
the matching `Authorization: Bearer <secret>` header for both Supabase and the
GitHub workflow before enabling it. Keep the secret out of committed files.

To inspect or restore the current schedule in the linked database:

```sql
select jobname, schedule, active from cron.job
where jobname = 'clipweave-vast-cleanup';

-- Reapply by name to update the existing job rather than duplicating it.
select cron.schedule(
  'clipweave-vast-cleanup',
  '*/5 * * * *',
  $$select net.http_get(
    url := 'https://www.clipweave.xyz/api/cron/vast-cleanup',
    timeout_milliseconds := 60000
  );$$
);
```

A successful cron run means the HTTP request was queued. Check
`net._http_response` for the actual HTTP status, timeout and error details.

Video-worker idle policy: sleep after 15 minutes without activity, then destroy
after 30 minutes total inactivity (not 30 additional minutes asleep). Cleanup
runs every five minutes, so destruction occurs on the next cleanup tick.

### Standard jobs on Enhanced workers — 2026-10-09

Standard routing tries its own pool first, then may borrow an already-running
Enhanced worker. Enhanced jobs never fall back to Standard. The job retains its
INT8 model and chosen resolution; worker telemetry and billing use the actual
assigned pool. Separate router request indexes are reused for each pool.

Set `VAST_BF16_ACCEPTS_STANDARD=true` only after replacing every Enhanced
worker with an image built from the updated worker repository. Enhanced startup
now downloads both INT8 and BF16; Standard startup still downloads INT8 only.
The worker validates the requested profile against the workflow model and
rejects BF16 on Standard hardware. The fallback is disabled by default so old
BF16-only images cannot accidentally receive INT8 jobs. Publish the updated
worker image, update the Enhanced template, replace old idle workers, then
enable this flag and deploy the updated application.

### Stalled Docker startup recovery — 2026-10-09

A shared Supabase lease coordinates startup checks across queued jobs in each
video pool. Polls check at most once a minute; the five-minute cleanup also
checks when no page is open. Only new Download complete/Pull complete events
reset the progress timer. Five minutes without progress marks a startup stalled;
ten minutes permits replacement on another machine. Missing logs alone
never trigger deletion, and worker status is rechecked immediately before deletion.
Running workers are protected. Failed machines are excluded for one hour without
relaxing GPU, RAM or price filters; expired exclusions are restored by checks.

At most two replacement attempts are allowed per pool recovery window. Intent
is durable before provider mutations so interrupted invocations resume the same
attempt. If the third startup also stalls, capacity is parked when no worker is
running and affected queued jobs fail through the existing atomic refund path.
The overall 30-minute queue deadline still applies and is never extended.
The service-only `comfyTR_vast_startup_watchdog` table migration has been applied.

Startup watchdog deployment: `dpl_2Vhyj33XduSURZowW8t74THgoNR8` is READY
on `https://www.clipweave.xyz`. This was a direct Vercel deployment; Git has
not been pushed. Verified the production build, policy/provider tests,
TypeScript, lint, database lease exclusion, and service-only access.

### Dual-model image rollout — 2026-10-09

GitHub build `37933140199` succeeded for worker commit `0b9797e`. Enhanced
workergroup `50229` now points to template `758485`, hash
`b20a3a5f1826d505e9ccff4eec0e8ca4`, with image `vast-0b9797e` pinned to digest
`sha256:ce3369dc2f323db0f3e32202a8a828f3d67c347856c43ea859e77c9c597835b1`.
There were no old Enhanced instances to retire. The Standard-to-Enhanced
fallback flag is enabled locally and for Vercel production/preview. The
production deployment is `dpl_AZLRWGYAh4vmNrRmHx7QcNvVAGEz`. New Enhanced
workers download both models before serving; the pool remains on demand.
This rollout did not submit a live render.

### Dialogue continuity correction

Director generation keeps completed dialogue out of earlier clip context during revisions and instructs the model to describe physical end states without quoting previous lines. Current-clip dialogue remains intact; intentional reprises remain supported. Existing generated audio is unchanged until regenerated.

### Dialogue and isolated-clip rollout completed - 2026-10-09

Director commit `0d09b3c` is live on `https://www.clipweave.xyz` through READY
production deployment `dpl_3DE1tZ96HZtZThjaJRn3wjusU81r`. Worker build
`37936924037` succeeded for commit `6e4977b`; both Vast pools now use image
`vast-6e4977b` pinned to digest
`sha256:a1a33820950b3c95e54b198e857f14dfd5d62dd4639c2ad3a4f8c5a82dd6d3f1`.
Standard group `48221` uses template `758536`; Enhanced group `50229` uses
`758537`. Profile selection, RAM/price filters, and the 15-minute sleep /
30-minute removal policy are preserved. Pools were idle with no old video
instances at verification. No live GPU render was submitted. Previously
rendered repetitions require prompt recompilation and regeneration.


## Continuation audio worker rollout — 2026-10-09

Both Vast pools now use worker `vast-a1f9167`, pinned to digest `sha256:a7e3cbdb84145c1e6972e5886a7be719b70f6369ea5d17838534daccf9909eb9` (successful GitHub build `37946635311`). Standard group 48221 uses template 758611; Enhanced group 50229 uses template 758612. GPU, memory, disk and price filters remain unchanged.

The extender rechecks restored disk state instead of reusing stale ComfyUI node results. Individual clip delivery validates Final Decode clip boundaries and preserves the exact video while muxing matching audio; fresh delivery bypasses legacy preview-audio repair. Six regressions pass locally and in the image build. A CPU-only check of the actual failed output preserved video and matched its continuation audio; no new GPU generation was submitted. Vast recycled the Standard instance onto the corrected image and was loading it at verification. Full rendering on the new image remains to be checked after startup. Failed historical jobs remain unchanged and need retrying. No frontend deployment is required for this worker correction.


## ClipWeave worker authentication — 2026-10-09

Video workers support ClipWeave-owned HTTPS authentication independently of Vast router signatures. Set server-only `CLIPWEAVE_WORKER_SECRET` and `CLIPWEAVE_WORKER_TLS_CERT` to the private template credentials, then enable `CLIPWEAVE_WORKER_AUTH=true` after rollout verification. Workers additionally need `CLIPWEAVE_WORKER_TLS_KEY` and exposed TCP 18290; never place the TLS private key in Vercel or any browser variable. TLS uses the certificate trust anchor and hostname `clipweave-worker`, with verification enabled. Test fixtures are explicitly non-production credentials.

Vast still provisions GPUs and supplies capacity metadata. ClipWeave verifies worker readiness/fidelity on its mapped HTTPS port and submits directly; signed video delivery callbacks and existing job settlement remain unchanged. Standard may borrow available Enhanced capacity; Enhanced cannot route to Standard. Wrong tokens, untrusted certificates, plain HTTP, mismatched profiles, busy workers and malformed requests are rejected. Repeat accepted job IDs do not rerender within the worker lifetime. Certificate/secret rotation requires matching platform and worker credentials; renew certificates before expiry. Authentication rollout is complete.


### Private HTTPS rollout and direct worker admission

Both pools now use pinned worker image `vast-492e16e@sha256:6edf8865e1813de5cd688425d53967d7e9ab96785f9071e39471bf4a80d82010`, published by GitHub build `37958748055` (final cache export was still running at verification). Standard uses template 758699; Enhanced uses template 758700. Templates expose TCP 18290 and decode deployment-specific certificate/key base64 variables on startup. Capacity sessions are created on primary port 3000 and ended on secondary port 3001. Twelve worker regressions pass locally, and Docker runs them before publishing.

`CLIPWEAVE_WORKER_AUTH=true` is enabled locally and in Vercel production/preview. Production deployment `dpl_AaSxste5niWr1pHt1ehjgrneHgRn` is READY. Account-owned worker discovery uses authenticated HTTPS readiness/profile/availability; Vast routing requests capacity only when no direct worker is ready. A live cache-only request was accepted, duplicate delivery was acknowledged without another job, and health returned ready and idle. Incorrect tokens returned 401. Three frontend auth/routing tests, TypeScript and focused ESLint pass. The TLS private key is absent from Vercel. Normal five-minute cleanup is restored with the existing 15-minute sleep / 30-minute removal policy; the temporary restore job is removed. No new paid video render was submitted.


## Verified-first GPU recruitment — 2026-10-09

Before requesting fresh capacity, ClipWeave checks verified on-demand offers against the current worker-group filters. If none match, recruitment switches to unverified hosts; it returns to verified hosts when matching offers are available during a later recruitment check. Checks are coalesced for 60 seconds per server process. Starting/running workers are preserved. Existing GPU/RAM/disk, reliability, price and excluded-host limits remain unchanged. This shared policy applies to Standard and Enhanced. No worker image rebuild or new environment variable is required.


## Current rollout and live validation — 2026-10-09

ClipWeave-owned authenticated HTTPS submission is enabled locally and on Vercel. Both pools use the shared pinned `vast-492e16e` worker image; no image rebuild is needed for the latest recruitment/watchdog changes. Frontend commit `b331522` adds verified-first recruitment: verified matching offers are preferred before fresh capacity is requested, with unverified hosts allowed when none match. Starting/running workers are preserved, and existing GPU, memory, disk, reliability, price and host exclusions remain enforced. Commit `4369cf2` reduces stalled Docker-image replacement from 15 to 10 minutes without new completed layers. The separate 15-minute idle sleep / 30-minute idle removal policy and 30-minute queue deadline remain unchanged.

Live Standard worker 55063044 (RTX PRO 4500) completed image/model setup, started ComfyUI, and accepted a render through the new authentication path. A subsequent render was observed actively sampling at step 1/15 with 100% GPU utilization. These observations confirm startup and active rendering, not final output quality or completed delivery for that subsequent render. The earlier job that exceeded the queue deadline remains failed with its reservation released and requires a new generation request.

Validation: four authentication/recruitment/fidelity-routing tests, two startup-policy regressions, TypeScript and focused ESLint passed. No new environment variable is required for verified-first recruitment or the ten-minute watchdog threshold.


## Session change record — 2026-10-09

### Render authentication and worker admission

- Added the worker's private HTTPS API on mapped TCP 18290: authenticated GET /clipweave/health and POST /clipweave/generate. Requests use a constant-time bearer-token comparison and verified TLS with the deployment certificate and hostname clipweave-worker. Missing/partial credentials fail closed; legacy templates with no credentials retain Vast's signed API. No Vast signature check is disabled.
- Added the platform's server-only HTTPS client with certificate trust verification, response/request limits, timeout handling and rejection of plain HTTP. Admission discovers account-owned instances and verifies readiness, availability, protocol and fidelity directly, without requiring a Vast ready grant or signature. Vast still supplies GPU provisioning, capacity demand and account instance information.
- Preserved signed progress/delivery/failure callbacks, job settlement and existing wallet reservation/refund paths. Busy workers reject another job; already-accepted delivery IDs are acknowledged without rerendering during the worker process lifetime.
- Corrected capacity session creation to primary port 3000; existing session completion uses secondary port 3001. Added a regression for this distinction, caught by the live cache-only acceptance probe.

### Configuration and deployment

- Local frontend .env.local contains CLIPWEAVE_WORKER_AUTH=true, CLIPWEAVE_WORKER_SECRET, CLIPWEAVE_WORKER_TLS_CERT and the provisioning-only CLIPWEAVE_WORKER_TLS_KEY. Vercel production/preview have the enabled flag, secret and public certificate; the private TLS key is absent from Vercel and browser variables. Restart localhost after environment changes.
- Private Vast templates pass the secret and single-line CLIPWEAVE_WORKER_TLS_CERT_B64 / CLIPWEAVE_WORKER_TLS_KEY_B64, then decode PEM values in onstart before /vast-start.sh. This avoids multiline launch issues and stays within Vast's 4096-character environment limit. Renew the certificate before expiry and coordinate credential rotation across workers and platform.
- Shared image: ghcr.io/ddstar1/comfyui_minimax_h3_extender:vast-492e16e@sha256:6edf8865e1813de5cd688425d53967d7e9ab96785f9071e39471bf4a80d82010. Standard endpoint 38350 / group 48221 uses template 758699; Enhanced endpoint 40231 / group 50229 uses template 758700. Both retain their existing resource and price limits. Enhanced can serve INT8 Standard jobs and BF16 Enhanced jobs; Standard cannot accept Enhanced jobs.
- Authentication production deployment dpl_AaSxste5niWr1pHt1ehjgrneHgRn was verified READY. Normal five-minute cleanup was restored after bounded verification maintenance, and the temporary restore job was removed.

### GPU availability and startup recovery

- Added verified-first recruitment for both fidelity pools. Before requesting capacity with no starting/running worker, check matching verified on-demand offers; if none exist, permit unverified recruitment. Re-evaluate during later recruitment, with checks coalesced for 60 seconds per server process. Do not replace a working host solely because a verified offer appears. Preserve all other limits and failed-host exclusions.
- Reduced stalled Docker-image replacement to 10 minutes without new completed layers. Retry countdowns and repeated old log lines do not reset the timer; new completed layers do. The five-minute stall warning, two-replacement cap and one-hour failed-host exclusion remain unchanged.
- The ten-minute image watchdog is distinct from model provisioning and from the idle policy. Sleep remains after 15 idle minutes, removal after 30 total idle minutes. The generation queue still expires after 30 minutes with reserved credit released; it does not restart automatically when a worker later becomes ready.
- No new environment variable or worker-image rebuild is needed for recruitment/watchdog changes. GPU offers can disappear between availability checks and rental, so fallback improves selection without guaranteeing immediate capacity.

### Verification and remaining limits

- Twelve worker regressions pass locally; image publication runs worker tests including real FFmpeg media checks. Four frontend auth/recruitment/fidelity-routing tests, two startup-policy tests, TypeScript and focused lint passed.
- Live HTTPS health accepted the correct secret and rejected a wrong token with 401. A cache-only request was accepted, its duplicate acknowledged without another job, and worker health returned ready/idle afterward.
- Live RTX PRO 4500 worker 55063044 completed all model provisioning and began rendering. A subsequent generation was observed at sampling step 1/15 with 100% GPU use. This record does not claim completed delivery or assess the subsequent output's audio/video quality.
- Historical failed jobs and previously generated media are unchanged. The preceding continuation-audio/cache corrections remain included in the shared image; retry affected jobs to produce new output.


## Interrupted-worker status reporting — 2026-10-09

Render status polls and scheduled cleanup now inspect the assigned Vast instance for accepted jobs. A confirmed stopped/exited/destroyed or missing worker triggers the existing atomic failure/refund path immediately instead of displaying stale rendering progress until the ten-minute silence timeout. Running/loading states and failed provider lookups do not by themselves mark a fresh job failed. The existing silence timeout remains a fallback. Status polling returns the persisted job after settlement so a concurrent successful completion is preserved. The interrupted live job was verified failed with zero charge and released reservation. Regressions cover worker states, provider errors, prompt failure/refund, completed jobs and jobs still waiting for assignment. This change reports interruptions; it does not claim to fix the underlying Vast mid-render stop.


## Cheapest-host recruitment — 2026-10-09

Fresh recruitment now searches verified matching on-demand offers ordered by reported dph_total and pins the worker group to the cheapest matching machine. If no verified offers exist, it selects the cheapest matching unverified machine. Subsequent checks remove the prior selection equality before searching again, preserving machine exclusions and all resource/reliability/price constraints. Existing starting/running workers remain in place. Current price caps are Standard $0.30/hour and Enhanced $0.80/hour. This selects from the live market snapshot; offers can disappear before rental and billed disk/network costs may add to the offer price. No-offer checks clear stale machine selections, and later checks can select newly available hosts. Regression coverage verifies price ordering from unordered offers, verified priority, unverified fallback, removal of prior machine pinning and protection of active workers. No new environment variables or worker image build are required.


### Current GPU rental price caps — 2026-10-09

Live Vast worker-group filters were updated and read back: Standard group 48221 permits dph_total <= $0.30/hour; Enhanced group 50229 permits dph_total <= $0.80/hour. Cheapest-verified-first selection is preserved. These are maximum offer prices, not target spending; separately billed storage/network charges can add cost. Other hardware, reliability and host-exclusion limits remain unchanged. Obsolete recruitment machine equalities were cleared so the next selection can consider offers within the higher caps. No environment change or worker-image rebuild is required.


## Explicit director dialogue — 2026-10-09

Shared director instructions now require complete exact dialogue text, speaker, language and ordered dialogue tags for every character line, narration and voiceover. A story beat supplied only by meaning is scripted by the director before MiniMax receives it; MiniMax is never tasked with inventing the wording. Existing user dialogue is preserved verbatim, nonverbal sounds remain descriptive, and physical performance stays flexible. The bundled skill documents the same rule; the server instructions enforce it independently of the uploaded skill version. This applies to planning, brief edits, requested changes and recompilation across projects. Existing compiled prompts/media require recompilation and regeneration to adopt the change.


## Automatic prompt-update completion refresh — 2026-10-09

Completed durable director jobs now directly reload the saved project revision before clearing the updating state. Completion no longer uses the general detail-load effect, which could reuse an old local draft and leave stale continuity/recompile messaging on screen. The selected clip is preserved, the authoritative project snapshot is marked persisted, and the revision input synchronizes with the saved requested-change field so successful submissions clear. Available Guest was verified server-side at revision 6 with no requested change or continuity-stale flag; both latest director jobs completed successfully. Browser end-to-end verification remains outstanding.


## Prompt continuity compilation order — 2026-10-09

Later clips in a continuous take cannot compile/recompile or submit a director change while an earlier clip in that take has a missing technical prompt, pending brief/change, or stale continuity flag. The UI identifies the first predecessor needing attention; the server validates the same policy against owned saved clip rows before enqueueing. Brief edits remain saveable as pending revisions while compilation is blocked. Independent takes are unaffected, and video render errors alone do not block prompt work. Regression tests verify all pending-context cases, ordered resolution, take boundaries and render-error independence; TypeScript passed.


## Generate ready story prefix — 2026-10-09

Full-story runs can now generate the ready clips from the top, stopping selection at the first unresolved prompt/reference issue. Ready unfinished clips are selected by default; later clips are disabled and marked as needing attention in the picker. Select-all selects only that ready prefix, and regeneration cannot expand selection beyond it. The server independently validates the saved prefix, pending brief/change fields, reference availability and director activity. Any active render or queued/running prompt compilation in the project blocks a new run. Existing valid completed clips remain reusable; historical render failures alone do not invalidate a ready prompt. Tests cover each prompt/reference issue boundary and first-clip failures.


## Latest platform changes — 2026-10-09

- Standard rental cap is $0.30/hour and Enhanced is $0.80/hour. New recruitment selects the cheapest matching verified host first and falls back to the cheapest matching unverified host when no verified offer exists. Existing starting/running workers remain in place; other resource, reliability and failed-host filters remain enforced.
- Stalled Docker-image replacement occurs after ten minutes without new completed layers. Worker idle sleep remains fifteen minutes and idle removal thirty minutes. Queue timeout remains thirty minutes with released reservations.
- Render polls and cleanup detect confirmed stopped/missing assigned workers, fail interrupted jobs through atomic settlement, and return the persisted result. Provider lookup failures alone do not fail fresh jobs; completion races preserve the successful saved result. The underlying Vast mid-render stop cause remains unresolved.
- The director now supplies exact words, speakers, language and speaking order for all speech. MiniMax must not invent wording for summarized dialogue beats. This applies to planning, brief edits, change requests and recompilation across projects. Existing prompts and media need recompilation/regeneration to adopt the rule.
- Completed durable prompt updates directly reload the saved project revision before clearing their loading state. The revision input uses the clip's saved requested-change field, clearing successful submissions without retaining stale local text.
- Later prompt compilation in the same take waits for earlier missing/pending/stale prompts. The interface identifies the predecessor; the server checks owned saved rows before enqueueing. Brief edits can still be saved, independent takes are unaffected, and video-render failures alone do not block valid prompt work.
- Full-story generation selects ready clips from the top and stops at the first unresolved prompt/reference issue. Later clips are disabled and marked as needing attention in the picker. Select-all respects the ready prefix; active renders and queued/running prompt updates block a new run. The server independently validates eligibility.
- Current valid prompts hide the Compile/Recompile action and its help icon. Missing prompts, continuity review and failed updates retain compilation/retry controls; submitted edits still compile automatically.
- Compilation help is a question-mark tooltip to the right of the action, replacing the permanent explanation. Compilation actions remain right-aligned against the left status. Question-mark and duration/quality/motion-fidelity lock tooltips close on outside click/tap or Escape. Motion fidelity has the same lock help as Quality. The regeneration spinner follows its status text on one line. Tooltip copy begins with “Update”.

Verification: focused continuity, ready-prefix, worker-state/auth/recruitment tests passed; TypeScript passed after the latest code changes. Two older broad director tests still fail on unchanged locked-edit expectations, and the studio component has pre-existing lint findings. Browser end-to-end verification of the latest interface changes is outstanding. Live worker 55063044 completed one video; its subsequent render was interrupted and verified failed with released credit. No new worker image is required for these frontend changes; the shared video pools retain pinned vast-492e16e.

## Public video playback (10 October 2026)

Video playback now resolves public URLs locally; opening a project no longer
makes per-clip `/api/videos/sign` requests. Configure
`NEXT_PUBLIC_VIDEO_R2_PUBLIC_URL=https://your-video-domain.example` in localhost
and Vercel before rebuilding/redeploying. The base points at the bucket root;
stored `r2:videos/...` keys are appended and URL encoded. Enable public serving
for the `videos/` prefix only: the storage bucket also holds private reference,
voice and dispatch objects. Public video links are accessible to anyone who has
the URL. Reference/voice signing, upload signatures and edit/render authorization
remain in place. The legacy `/api/videos/sign` compatibility route returns the
same public URL after its ownership check; the studio does not call it.

Merge downloads use the public URL. Configure CORS on the public video host for
localhost and your deployed app origin to preserve streamed downloads, progress
and the saved filename. Without CORS the browser fallback may open the MP4.
Legacy Supabase playback uses `getPublicUrl` and requires a public video bucket.
This section supersedes older references to signed video previews/downloads.

### Public images and audio

Reference images, uploaded voice samples, platform voices and personal voices
now use permanent public playback URLs as well. Set
`NEXT_PUBLIC_MEDIA_R2_PUBLIC_URL` to the same public R2 base URL (or a separate
media domain); it falls back to `NEXT_PUBLIC_VIDEO_R2_PUBLIC_URL`. This is set
locally and in Vercel Production/Preview/Development. Redeploy after changes.
The library constructs R2 image URLs locally without per-image API calls.
Director planning/revisions and story runs accept and resolve this public media
host. Uploads, deletion, voice status and project access remain authenticated.
Legacy Supabase voice buckets must be public for `getPublicUrl` playback.
Personal voice media is also public to anyone who has its URL.

This supersedes the earlier instruction to expose only video media: public
serving now includes `references/`, `audio/`, `voices/` and `voice-references/`.
Keep `dispatch/` payloads inaccessible through the public host. URL helpers
reject dispatch keys, but bucket/CDN access rules must enforce that separately.

### Reference library reuse

The studio keeps the signed-in account's reference library in memory across
project switches. Uploads, deletions, category edits and voice changes update
that state immediately. Reloading the page or signing into another account
loads fresh data; the library error's retry button still explicitly reloads it.

Inside a project, the library lists that project's picked references first. Each
group keeps the normal date-added order, and search and category filters still apply.

### Production speed verification

The public-media/reference-cache release is deployed to `www.clipweave.xyz`.
All 45 production HTTP samples returned 200. Admin analytics remains the
largest measured API delay (2.54–3.30 seconds); wallet took 0.78–1.62 seconds.
Production clip switching and unsigned public video playback were verified in
the browser. HTML response timings do not represent full application load.
See `docs/performance/production-audit-2026-10-10.md` and its raw timing JSON
for measurements, remaining bottlenecks and verification limits.

### Additional loading optimizations — 10 October 2026

Project summaries display independently of background showcase preparation; a
successful seed refreshes summaries without hiding the current list. Project
assets load alongside clips and references. Initial project loading omits prompt
archives entirely. `loadClipPromptHistory` retrieves one owned clip's archive
before browser-side revisions/split application; durable Director jobs continue
to archive revisions on the server. Ordinary saves without loaded history do not
replace or delete archived versions. Admin analytics datasets and pricing load
concurrently; pagination within each dataset remains sequential.

New loading/continuity checks and TypeScript pass. A live 21-clip loader check
returned in 681 ms with no initial archive, and an on-demand check retrieved five
versions. This is one local sample, not a production performance guarantee.
The older analytics tests now use the current four-argument `generations` signature. All 14 focused tests pass.
These changes are included in the October 10 loading optimization release.

### Active showcase playback and admin balances

Only the active landing showcase card exposes playback controls. Leaving a card
pauses its video; returning does not resume it automatically. Inactive cards use
preload none and disabled clip selectors. Playback events are scoped to their
card so an old pause event cannot clear another card's playing state.

The admin user table includes each user's current available wallet balance.
Balances come from the existing authorized analytics wallet dataset; reserved
credit remains part of the separate total wallet liability.

### Production follow-up verification

Release 04c6ecd is deployed to www.clipweave.xyz. All 45 sequential HTTP samples
returned 200. Admin analytics median was 1,621 ms, versus 2,862 ms previously
(about 43% lower). Wallet remained slow at 1,478 ms; platform voices took 807 ms.
These small samples include network travel and do not measure full page usability.
Production Playwright verified that switching showcase cards pauses the previous
video, removes its controls and leaves only the active card's controls enabled.
See docs/performance/production-audit-followup-2026-10-10.md and its raw JSON.

### Wallet and voice request reuse — 10 October 2026

The browser reuses account-scoped wallet responses for one minute across studio
pages. Render reservation, completion/failure, voice status changes, manual
balance refresh and returning to the page force fresh balance requests. Payment
redirects reload the browser cache. Billing authorization stays server-side.
Concurrent ordinary reads share a request; older responses cannot overwrite a
forced refresh. Sign-out clears caches, and switching accounts discards old data.

The platform voice catalogue is cached for five minutes and shared by the voices
page, voice picker and reference-name resolution. Returning to the voices page
checks the cache; Refresh platform voices bypasses it. Queued/running private
voices poll only the private-voice endpoint every five seconds, with overlapping
polls combined. Platform catalogue polling has been removed.

Five cache/network tests and TypeScript pass. Focused new-code lint passes; full
studio lint retains two pre-existing story-run effect errors. These changes are included in the October 10 account-loading release.


### Rental filters and account menu — 10 October 2026

Standard worker group 48221 is capped at $0.30/hour; Enhanced group 50229
is capped at $0.80/hour. Cheapest verified offers retain priority; unverified
offers remain the fallback. Resource and failed-host constraints are retained.
The market snapshot found 2 verified and 2 unverified Standard offers, and no
Enhanced offers. Availability changes; counts are not reserved workers.
These are offer price caps; separately billed storage/network can add costs.
No worker-image rebuild is required for these filter changes.

Open studio uses a native /studio link: navigation starts on click, and account
and project fetching happens on the destination. Menu-triggered route prefetch
is removed. Desktop account actions have separate rows with Log out last.
Mobile Studio/Log out share a 2:1 row; mobile Sign in (ghost)/Create account
share equal widths. Log out retains its light-red background. Auth submit buttons keep their own spinner and skip extra click feedback.
Wallet and platform-voice caching changes described above are included in this
release; server-side billing checks remain authoritative.

### Production account-navigation verification

Release e7fa75f is live. All 45 HTTP probes and 13 functional browser checks
passed; no page JavaScript errors were recorded. Wallet/catalogue reuse, forced
refresh, desktop/mobile menu layouts, native studio navigation, protected APIs
and inactive-video pausing were verified. Pending personal-voice polling was
checked with mocked data; no paid generation or checkout was started.
Initial browser opening still took about 8.8 seconds for project cards and
30.1 seconds for the 21-clip project in single samples including automation
overhead. These are distinct from HTTP timings and require further profiling.
See docs/performance/production-extensive-2026-10-10.md for scope and limits.

## Studio loading shell and trace — 2026-10-10

Studio routes now serve a lightweight loading shell with working navigation before the client editor loads. The editor loads through a separate dynamic entry component. Local browser User Timing entries named `studio:*` measure module loading, session lookup, project summaries and project detail queries; they contain no account IDs, prompts or remote telemetry.

The full-story picker excludes clips needing attention from its initial selection, disables their checkboxes, and shows a red border, red warning text and a top-right exclamation icon. Earlier continuity issues still determine eligibility.

The signed-in local trace completed with no browser errors: 13.0 seconds to the project list and 20.4 seconds to the project editor. The detail query itself took 1.08 seconds; most delay preceded client startup. These development samples include compilation and are not production benchmarks. A second login attempt failed. See `docs/performance/studio-loading-trace-local-2026-10-10.json` and the loading report for the evidence and limitations. No database migration or worker image rebuild is required.

## Startup progress — 2026-10-10

Queued video jobs distinguish looking for GPU capacity, downloading the worker image, downloading models, and starting ComfyUI. The pool watchdog caches sanitized startup observations once per minute; queued jobs reuse these observations until a worker accepts the job. Rendering callbacks then take precedence. Startup is shared pool preparation, not a promise that a specific worker has been assigned.

Image percentages are explicitly per Docker layer when provider logs contain byte counts; an overall image percentage is unavailable and is never guessed. Model transfers report the model index/count and byte percentage through Hugging Face progress callbacks, with a spinner when the transfer backend supplies no byte progress. Standard provisions five models and Enhanced six, including its Standard fallback model. Cached models skip downloads. ComfyUI readiness clears startup status. Existing timeout/refund and host replacement policies remain intact.

No database migration is needed. The frontend and a new Vast worker image must both be deployed; existing containers retain their old reporting until replaced normally.

The production signed-in loading trace passed: Studio list 5.98 s, project editor 6.37 s, zero browser errors. These are single browser samples against Vercel, not local development or a cloud-hosted test runner. Image byte increases now count as genuine watchdog progress; repeated byte counts and retries do not.

Worker model progress supports both the newer Hub callback API and the older ComfyUI Hub progress context, including parallel HTTP/Xet transfers. Legacy worker download logs still show the model-download phase without invented percentages. The image build checks that its installed Hub exposes a supported progress API. The first image attempt was rolled back after live validation found an unsupported callback argument; the compatibility build is the rollout target.

Final startup rollout: Vast image vast-2656188, pinned to sha256:9f39e9d4e18dfb94288b332fc3b3b8d4c88e2af744290f599edb1fd6b3db4170, passed its cloud image build and is configured on both video worker groups. Price caps remain Standard $0.30/hour and Enhanced $0.80/hour. No active render jobs or video worker instances remained at final verification. New instances use this image. No paid video was generated for validation. Startup/model percentages refresh from cached pool observations approximately once per minute; phases can be skipped when already cached. See docs/performance/vast-startup-rollout-2026-10-10.json for the deployment record.

### Brief and prompt consistency

The Director returns the readable brief and technical prompt together. Plain recompilation preserves the title but no longer overwrites the returned brief with the previous description. Spoken lines must appear verbatim in both versions in the same order; title-card lettering is not dialogue. Revising a scene with no assigned speaking beat cannot import dialogue from surrounding clips. Mismatched saved prompts need review and recompilation, and are rejected before rendering or included-story selection. Camera and timing details can remain more detailed in the technical prompt. Action and speaker agreement are also explicit Director instructions; text checks do not prove semantic equivalence of every visual detail.

### Startup progress accuracy (2026-10-11)

Startup progress retains the last known phase for the same worker when provider logs are temporarily unavailable. Stale observations show “checking progress” and hide the percentage; an existing worker without readable startup events shows preparation rather than GPU search. Model downloads run concurrently: “model file N/M” identifies a file, not the number of completed downloads. Percentages are labelled “This model” or “This layer”; rendering retains its completion metric. The application-only change requires no worker image rebuild.

### Frontend image budget (2026-10-11)

Maintained image assets must be at most 300,000 bytes. Removed unused starter icons, obsolete reference artwork, unused landing photos, and duplicate PNG story references. Status generation uses compressed WebP backgrounds and caps generated JPEG downloads at 300 KB. Keep the email logo, app icon, documentation screenshots, seed references, and status source backgrounds: they have uses beyond direct page imports.

### Render reliability follow-up (2026-10-11)

The startup display fix was pushed as frontend commit 87ba09a and Vercel reported a successful deployment. Missing provider logs retain the same worker's known phase with a checking-progress indicator and no stale percentage. This is a display correction, not a fix for workers stopping during rendering.

The later render 76ee8beb-0055-4e59-ac7d-175291a215d8 reached sampling step 20/22. Its last heartbeat was 07:38:55 UTC and last progress 07:39:09 UTC. Stop observations began at 07:45:02 UTC; the application failed and refunded the job at 07:50:03 UTC after provider stop confirmation. The preceding render completed successfully. A subsequent provider lookup returned no instance, and the log service reported no such container for instance 55351923. The shutdown cause remains unresolved; do not describe the startup display fix or heartbeat protection as resolving this failure. Future diagnosis requires worker/daemon logs retained before the instance disappears.

### Announcement validation and Vast rental filters (12 October 2026)

The Director recognizes "announces" as an assigned speaking beat, including the Production Value brief. Exact quoted words still must match the technical prompt, and silent scenes still reject added dialogue. Regression checks cover announcements, silent briefs and altered spoken words.

The live Standard rental filter now requires at least 24 GB VRAM, at least 32 GB system RAM and 80 GB disk, with a $0.45/hour cap. Standard and Enhanced live location filters exclude CN to match Vast's broker eligibility rule. The larger-RAM worker selected for this three-clip batch is a precaution following an earlier finishing failure; an out-of-memory cause was not confirmed and the saved RAM minimum remains 32 GB.

Standard VRAM was restored to a 24 GB minimum after Production Value completed on a 32 GB RTX 5000 Ada with an observed provider VRAM peak of 22.4 GB. The $0.45/hour cap, 80 GB disk and 32 GB system-RAM minimum were retained. This observed peak does not establish that a 20 GB worker is sufficient.

Dialogue validation now shares one reporting-verb vocabulary between detecting assigned speech and checking exact quoted words. It recognizes admits, confesses, declares, states, remarks, responds, mutters, murmurs and other common speaking verbs, so Mia’s First Mistake is not incorrectly classified as silent. Regression tests use the confessional brief and verify that altered or missing supplied dialogue and speech imported into a silent scene are still rejected. Existing failed Director receipts are historical; recompiling a brief uses the corrected validator.

Dialogue comparison ignores quotation delimiters, including single versus double nested quotes, while retaining word-internal apostrophes such as Don’t and requiring the same supplied words and order. Quote extraction pairs curly and straight double-quote delimiters correctly, and clarifies is recognized as a speaking verb. Regression cases cover Don’t Touch My Snacks, nested quote styles, omitted words and changed dialogue.

Director structured output now restricts reference IDs to an enum of the current project's owned references; projects without references require an empty array. The server still rejects unknown IDs. Repeated known reference slots are safely collapsed while all Picture labels are remapped to preserve their original image identities. Regression tests cover malformed IDs, no-reference projects and duplicate-slot remapping. Prompt revalidation uses enqueueDirectorJob and processDirectorJob, the same durable job and validation functions called by the user workflow; saved briefs are not manually patched.

Speech validation also recognizes a semantic points-out speaking beat (for example, Mia points out that Kai is already at three) and common gerunds such as replying and answering. Silent pointing at a prop remains a gesture, not assigned speech. Regression tests cover these distinctions and preserving gerund-introduced quoted dialogue.

Quoted spoken phrases are compared as complete word sequences rather than whole speech tags. This accepts punctuation-only differences and a preserved quoted phrase within a combined speaking beat (such as I notice followed by the brief's assigned reassurance). Word-internal apostrophes remain significant; altered words, word-prefix substitutions, hidden dialogue and reordered dialogue remain rejected by regression tests.

Enhanced motion fidelity is paused as coming soon, matching High quality. The dropdown disables Enhanced, the capability endpoint reports enhanced=false, and new Enhanced render submissions return a choose-Standard message even for previously saved selections. Standard generation remains available.

Validation for the Enhanced pause: TypeScript checking and a full Next.js production build using webpack passed, including page generation. The initial hosted deployment failed; the deployment is retried after this successful build verification.

The Add references to project picker refreshes the account library whenever opened, resets its search/category filters and ignores stale overlapping fetch results. A visible Upload a new reference action reuses the existing upload form. Successful uploads link the image to the originating project and return to the refreshed picker; cancelling returns there too. Reference-slot assignment for individual clips still happens during normal Director compilation. Production webpack build, TypeScript and reference/project loading checks passed.

The clip trim timeline includes a time ruler, a video track and a playhead, with
selection and removed sections overlaid. Cancel and Restore original video
always appear with text on a separate row below Preview edits and Save edit.

Background sound Delete buttons use red with white text. Upload sound displays
byte-based transfer percentages and a progress bar, followed by Saving sound
while the server prepares the audio. Failed uploads clear progress for retry.

The generated clip modal uses the video player’s built-in download option;
the duplicate Download button below the player has been removed.

## Host disk-full recovery — 2026-10-25

A loading worker reporting `no space left on device` / `ENOSPC` in current
provider status qualifies for replacement immediately on the next startup check,
including when the log API is unavailable. Historical log errors do not override
new download progress. A one-hour machine exclusion preserves the hardware and
price filters. Pending deletion is durable, retried at most once per minute, and
reconciled against individual provider disappearance before recruitment. Fresh
assignment, running state, uncertain identity, lease loss or database errors
protect workers. Events record the disk-full reason, demand/standby scope and
provider-confirmed removal without storing raw startup logs. No schema, worker
image, environment, cron URL or authorization-header changes are needed.

### Vast endpoint funding errors

Queued video dispatch checks the account balance before waking a retained GPU
when its endpoint is stopped or suspended. A confirmed balance below Vast's $5
activation minimum fails the render with an actionable funding message and
releases its wallet reservation through the existing failure RPC. It does not
keep renewing the dispatcher or display indefinite preparation. The same safe
error handles a provider activation rejection after preflight. Active endpoints
can continue using existing capacity below $5; unrelated 403s and unavailable
balances are not mislabelled as funding failures. Raw provider bodies and
credentials are never exposed in the error.

On 2026-10-29, the owner requested removal of blocked worker 58293331. Its
queued job and story run received the funding error, the endpoint was suspended,
and Vast confirmed the instance was removed. This also removed that legacy
instance-local model cache. Future rentals still require separate model volumes.

### Local-volume mount compatibility (2026-10-31)

Vast rejected the legacy deep model path as a `volume_info.mount_path` and native
serverless workers were observed launching without their requested volume. New
managed launch arguments mount the volume at `/data`. Before runtime/model
downloads, onstart requires an actual mount there, then links the fixed image
model directory `/runpod-volume/runpod-slim/ComfyUI/models` to `/data`. Missing
mounts or an occupied non-symlink model directory stop startup explicitly; they
do not populate the temporary container disk. Existing managed deep-path
arguments migrate on the next recruitment refresh.

The current web-render worker was recovered using explicit instance creation
with `volume_info` at `/data`; Vast's volume inventory confirmed its attachment.
The same volume retains both models and the runtime cache after worker deletion.
Mount, quote-preservation, migration, and real-shell missing-volume tests cover
the managed argument changes. Native recruitment with the corrected arguments
still needs a subsequent launch verification; the current recovery alone does
not establish that native autoscaling honors every launch override.

### Atomic local-volume allocation (2026-10-31)

This replaces the native-autoscaler mounting path described above. Volume-backed
rentals use explicit application-managed on-demand instances; the native pool
stays suspended. Native tests ignored volume link arguments and legacy volume
environment mappings.

Existing ranking, hardware/region/price filters and the shared storage budget
select a GPU and compatible volume. Under a durable profile lease, ClipWeave
refreshes the offer and includes authoritative `volume_info` at `/data` in the
actual creation request. It requests an initially stopped contract, but live
Vast testing showed that some provider versions ignore this and start running.
The code therefore reads actual state, worker identity and the provider volume's
instance association, machine, size, profile and status. An unconfirmed mount
blocks rendering and immediately stops an unassigned running worker. Startup
independently requires the mount before downloading models.

Unknown create outcomes retain a durable intent to prevent duplicate rentals.
Confirmed HTTP rejections release that intent for a fresh offer retry. A
`success:false` response with a real contract is independently reconciled rather
than mistakenly treated as no rental.

Managed workers use authenticated HTTPS protocol2 and ClipWeave's existing job
heartbeats, signed delivery callbacks, credits and idle cleanup. Native protocol1
workers retain their signed capacity-session requirement. The existing slim
image obtains its reviewed handler from a short-lived signed private R2 URL and
checks SHA256 before installing it; workers need no GitHub credential. The source
is uploaded before allocation and bundled in the server build, with a regression
checking it matches the reviewed worker file. Installation failure stops startup.
Worker deletion keeps the separate model volume and runtime/model cache.

The native endpoint's $5 activation preflight applies only to the legacy path;
managed creation uses the provider's actual rental admission. No proactive spare
or GPU-free model preparation is enabled.


### Managed GPU launch recovery and verification priority (2026-10-31)

Recruitment ranking v6 keeps unresolved startup faults last, then prefers Vast
verification tier before retained-volume reuse, quoted model-storage cost, render
proof and GPU price. All hardware, region, spending and exclusion filters remain
hard constraints. A cheaper unverified cache cannot outrank a healthy verified
host. Retained-host quote failures defer allocation instead of silently buying a
fresh cache; recruitment audits record the retained machines checked and quoted.

An explicit Docker invalid-port rejection before container startup is detected
under the managed-profile lease. After confirming ownership and that no active
render is assigned, the platform records the host failure and deletes only that
GPU contract, preserving its separate model volume. The queued request retries
selection on the next poll with a visible launch-retry status. Three failures in
one hour stop automatic recruitment and fail/refund the waiting render. Assigned
renders are protected from this cleanup. Inventory reads honor one short 429
backoff; paid provider mutations are never automatically replayed.

Managed recruitment passes its freshly leased inventory into offer selection,
avoiding a redundant third account listing that triggered Vast HTTP 429 during
the Callum render. The allocation and mount readback checks remain in place.

Render liveness correction (2026-10-31): ten minutes without either a heartbeat
or progress fails/refunds an assigned render independently of its stage deadline.
Previously the 25-minute loading allowance masked dead worker processes while
Vast still reported their containers as running. Fresh progress or heartbeats
continue to protect slow, live loading; settlement uses the existing atomic
unchanged-job check. The Callum worker process was killed during loading on a
64 GB host; RAM exhaustion is suspected, not confirmed by kernel OOM evidence.
Host verification does not establish sufficient workload memory.

H3 recruitment now enforces at least 96 GB system RAM (`cpu_ram >= 96000`
in Vast search units), including retained-volume host quotes. Higher saved
minimums remain higher; verification, volume reuse and price cannot waive this
requirement. Generation is paused at the owner’s request while the ElevenLabs
workflow is reviewed. No audio, image or video generation is authorized by this
configuration change.

## Voices quick-tag filter and "Update all prompts" — 2026-11-22

**Voices page quick tags.** The chips (Nigerian, British, Female, Male, Dramatic,
Calm) set a capitalised tag such as `Male`, but voice tags are lowercase and the
filter compared them exactly, so no voice matched and the tag dropdown fell back
to "All tags". Matching in `src/components/user-voices.tsx` is now case-insensitive
and by whole word: a compound tag such as `british-nigerian` matches both the
British and Nigerian chips, and `male` never matches `female`. The dropdown shows
the active chip's value even when no voice has exactly that tag.

**Update all prompts (server-driven).** The Clips tab has an **Update all prompts**
button beside Add clip. It starts a server batch that runs the existing
single-clip Director revision (`comfyTR_director_jobs`, `processDirectorJob`) on
each clip whose prompt is missing, stale, has a pending change or disagrees with
its dialogue, one at a time in position order. It keeps running if the page is
closed or reloaded; the page follows it by polling.

- **Pieces:** table `comfyTR_director_batches` (status, done/total, current clip,
  stop flag, error, lease) with a unique index allowing one running batch per
  project; RPCs `comfyTR_start_director_batch`, `_claim_`, `_step_` and `_finish_`
  (service role only); `src/lib/server/director-batches.ts`; and
  `POST/GET/PATCH /api/director/batches` (start, latest batch, stop). Tests:
  `supabase/tests/comfyTR_director_batches.sql`.
- **Order and re-checking:** finishing a clip marks every later clip stale, so the
  loop reloads the project and re-selects the first clip still needing a prompt
  after every step, and the total can grow. It builds the same request the Studio
  sends for one clip and reuses `enqueueDirectorJob`/`processDirectorJob`, so the
  Director prompt, output contract and one-job-per-project index are unchanged.
- **Skips and stops:** clips that already have a video are skipped (revising one
  replaces its renderable version). It stops at the first failure and names the
  clip; a proposed clip split ends it as `needs_review` and opens the usual review
  dialog. Stop ends it after the clip being updated. Starting is refused while a
  render, a full-story run or another prompt update is active, and manual prompt
  updates are refused (409) while a batch runs.
- **Recovery:** the worker renews a 10-minute lease. The cron route and the local
  startup loop resume running batches whose lease expired, for example after a
  deploy restarted the server, and a status poll of an expired batch resumes it.
  Finished batches are deleted after seven days.
- **Connection loss:** the server row is the source of truth. A failed or slow
  check never clears a run the page knows about: the button keeps showing
  "Updating n of m · reconnecting…" and retries every 5 seconds (and immediately on
  `online`/tab focus) until a check succeeds and the server reports the batch has
  ended. The last known running batch is also kept in `localStorage` so a reload
  on a bad connection does not look idle. Manual updates are refused by the server
  while a batch runs, whatever the page shows.
- **Why it's unavailable:** the button uses `aria-disabled` rather than `disabled`,
  so clicking it while unavailable shows a toast with the reason (example project,
  library loading, full-story or render running, another update running, nothing to
  update, or already stopping) and does nothing else.
- **Cost:** each updated clip is one paid Director call, logged through
  `recordUsage` like a single update. The button asks for confirmation first. No
  audio, image or video generation is started; the owner's generation pause is
  unaffected.

The database functions pass `supabase/tests/comfyTR_director_batches.sql` against
a throwaway local PostgreSQL 16 with stand-in tables. The migration has not been
applied to the production database, and the loop, routes and button have not been
exercised end to end.

The quick-tag fix was deployed to the VPS from `main` on 2026-11-22 and passed the
public health check.

## Idle database traffic reduced — 2026-11-23

The `pg_cron` job that calls `/api/cron/director-jobs` ran every minute whether or
not anything was queued, costing about five Supabase requests and two log lines per
run (roughly 7,000 requests and 2,900 Postgres log lines a day). Migration
`20261123050000_comfytr_recovery_cron_only_when_needed.sql` changes it to run
every three minutes and only when a Director job, planning job or bulk prompt
batch is queued or running, which is all the recovery code acts on, so idle
periods make no call at all. Cleanup of finished Director jobs and batches older
than seven days moved into a daily in-database job (`comfytr-prune-director-records`).
The batch housekeeping in `recoverDirectorBatches` also runs at most every six
hours per server process. Recovery after a crash can now take up to three minutes
longer. The migration was applied to the production database on 2026-11-23, and the
first guarded run reported "0 rows" (no website call).

## Admin analytics for persistent storage

Shared video recruitment and dedicated GPU searches sample local Vast volume offers asynchronously, before applying the storage price ceiling. Each process checks a machine at most every six hours after success and backs off five minutes after failure. A successful search without a matching 40 GB offer records no quote. Failed or truncated searches leave prior observations intact.

The dashboard uses one latest observation per physical machine during the selected period. It scales the cheapest local 40 GB rate to 31 days for each size, reserving another 40 GB of disk capacity for the container. Missing prices and insufficient capacity are excluded from the mean and median. These estimates do not authorize rentals or change host selection.
