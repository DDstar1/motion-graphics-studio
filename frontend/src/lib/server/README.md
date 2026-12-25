Last updated: 2026-12-18

## Real website and app screens in Story clips — 2026-12-18

Story clips render with Ref2VA at the video's size (640×1152 at Standard 9:16), so a
screenshot is redrawn rather than copied. Before this change the Director never asked for
screenshots and wrote "keep text abstract", so advert clips for a real website showed
invented interfaces with jumbled text. Now (`director.ts`, "REAL PRODUCTS AND INTERFACES"):

- When a story promotes a real website, app or product, the Director suggests the screens
  it needs with `source: "upload"` (category `Object`): the description tells the creator
  what to upload. `source` is required in the Director's response schema and optional on
  saved suggestions (`director-contract.ts`); upload descriptions get no image-style prefix.
- Upload suggestions are never generated: they don't get `autoStatus: "pending"` after
  planning (`studio.tsx`), `autoAttachSuggestedReferences` skips them and
  `generateOneSuggestedReference` refuses them. Their card shows "Upload a real
  screenshot" with only the upload and choose controls (`clip-editor.tsx`).
- With a screenshot attached, the Director defines it as its own subject, marks it
  `fully_preserved`, quotes only its large real text verbatim, keeps small print too small
  to read, stages it large, flat and straight-on with a static camera or slow push-in, and
  changes screens with a cut or fade. Without one it shows people, products or icons
  instead of an invented interface.

Tests: `tests/real-screen-references.test.mjs`. Whether H3 keeps large headings legible
from a 640-pixel-wide screenshot is unverified until a paid render.

## Account GPU start time was never saved — 2026-12-18

`comfyTR_tick_rental` charges an account GPU only when `instance_started_at` is set, and
releases the rental right after the clip when it is not. The allocation sent
`(dph_total * 100).toFixed(8)` to `comfyTR_confirm_gpu_allocation`; Vast prices repeat
(0.97035555…), so the rate rounded above the quote stored by `comfyTR_ensure_account_gpu`
and the database rejected it ("GPU rate exceeds the accepted quote", logged as
`dispatch_error:[object Object]`). Every account rental since the per-account GPU change
had no start time: its clips were charged nothing for GPU time and story runs paused
after their first clip ("Rental quote expired"). `confirmedRateCents` now rounds down to
8 decimals. Rentals and clips before this fix were not back-charged.

## Account GPUs that never start — 2026-12-18

A rented account GPU on machine 67877 stayed in Vast's `created` state with
"failed to inject CDI devices: unresolvable CDI devices …/gpu=2": the host could
not hand its GPU to the container. The startup watchdog already treats this as a
failed launch (`failedVastContainerCreation`), but it only watches the shared worker
pool. The account-rental path only recognised the Docker bad-port error, so the
clip waited indefinitely.

- `managedDockerLaunchFailure` now also matches `failedVastContainerCreation`, so the
  rental path deletes that GPU contract, records the machine in
  `managedLaunchFailures`, frees the rental and re-queues the clip.
- A few minutes later Vast stops retrying such a GPU: `intended_status` becomes
  `stopped` and the message becomes "retries exceeded". `failedVastContainerCreation`
  matches that too while `actual_status` is still `created` (the container never ran);
  without it the rental path kept trying to restart the stopped GPU.
- `recentLaunchFailureMachines` excludes machines that failed within the hour, plus
  quarantined hosts, from `dedicatedGpuQuote` in `ensureAccountGpuRental` and the
  rental renewal in `gpu-rentals.ts`. Otherwise the same broken host would be rented
  again whenever it is the only qualifying offer.

## ElevenLabs narration in Story projects — 2026-12-18

The Story tab's **Narration engine** is the creator's choice: **Standard** lets H3 speak
the narration, **ElevenLabs** lays a recorded voice over the finished clip. An empty
voice shows as Standard. Until this change ElevenLabs only worked in legacy
`project_kind = "narration"` projects; a Story project kept H3's narration.

- `elevenNarrationOverlay` (`../narration-workflow.ts`) decides which finished clips
  `apply-narration.ts` changes. Legacy narration projects still mute and trim to the
  narration beat. Story clips whose `voice_mode` is `narration` keep their planned
  length and their own sound (ambience, footsteps, music); the ElevenLabs recording is
  mixed on top. Mixed clips are not handled yet.
- `apply-narration.ts` validates and captions with `clipNarration` (`<n>` words, `<d>`
  for legacy prompts), the same text `updateClipNarration` records.
- So H3 does not voice the narration as well, `assembleH3Workflow` sends an
  ElevenLabs Story narration clip without the sentence carrying the `<n>` words
  (`withoutNarratorLines`) and without a narrator sample, and asks for no narrator or
  voiceover while keeping the ambient sound and music. Only the target clip's prompt
  changes; earlier clips in the chain keep their saved prompts. Whether H3 then stays
  free of any voice is unverified until a real render.
- Tests: `tests/story-eleven-narration.test.mjs`. Seven older cases in
  `narration.test.mjs` and `render-workflow.test.mjs` already failed before this change.
- Not covered: mixed clips with ElevenLabs narration, and already-rendered clips. A
  clip only gets the overlay when a render or edit finishes after this change.

## Reference resolution must invalidate old prompts — 2026-12-18

Apply migration `20261218080004_resolved_references_require_prompt_update.sql`.
Clearing a successfully generated suggestion also marks the clip and continued
successors dirty atomically. Retain the existing compiled `reference_ids` and
video paths until recompilation; changing image-slot order alone would mismatch
the prompt's Picture numbers. Do not restore validated status merely because a
dirty clip keeps its previous video.

Automatic revisions use one durable Director batch after outstanding image
suggestions resolve, and enqueue it before returning from the image API. They
no longer launch multiple mutually exclusive single-clip jobs. A failed or busy
queue attempt leaves dirty markers for recovery or Update all prompts.
`clipReferenceMentionError` must receive the saved compiled reference IDs on
render admission, including an empty array: this checks ordinary subject names
as well as explicit handles against current owned, active project images.
Keep all checks before render-job reservation and provider calls.

## Starter-credit admission — 2026-12-18

`starter-credit.ts` checks the unique grant record, then reads authoritative
account creation/verification fields through `auth.admin.getUserById`. Eligible
accounts are verified, non-anonymous signups from 2026-12-17. It uses
`liveNgnPerUsd()` and invokes service-only, SECURITY INVOKER
`comfyTR_grant_starter_credit`, passing the trusted Auth metadata. This avoids
granting the service role direct SELECT access to `auth.users` or adding a
privileged public function. Browsers cannot choose the account, rate or amount.

The RPC atomically claims one owner grant, adds `floor(3000*100/rate)` USD cents
to the existing wallet without changing reservations, and inserts one
`starter_credit` ledger entry. A failure rolls back all three writes. Both grant
and ledger have per-owner uniqueness. Future rate changes cannot regrant credit.
The grant table is RLS-enabled and server-only; existing wallet owner-read
policies expose the resulting balance. Network/rate failures leave the grant
unclaimed and return a retryable message.

Call sites: wallet GET, rental quote POST, and automatic account-GPU admission.
Production migration and the six-account missed-rollout repair are verified.
Tests exercise the real grant and GPU-admission SQL, including the $0.54 hold.

## Account-isolated render GPUs — 2026-12-17

`account-gpu-rental.ts` resolves only the owner's live rental or obtains a new
eligible quote. `comfyTR_ensure_account_gpu` atomically creates/reuses the rental,
reserves wallet credit through the existing rental accounting, and attaches the
job and full-story run. Same-account races reuse one active rental; other
owners receive separate rental labels. Legacy unstarted dispatch claims can be
converted transactionally without changing their claim marker. Shared upgrade
flags are cleared. Assigned/running shared clips finish normally.

Render submission and dispatch enforce this default independently. Missing
funds cannot launch a GPU. Failed allocation has no shared-pool fallback.
Startup progress reads only the matching rental's instance and resets when
that instance changes. Explicit `CLIPWEAVE_SHARED_GPU_QUEUE=true` is the retained
operator rollback. Standard's approved cap is $1.00/hour (raised from $0.70 on 2026-12-18) in both search and the
database constraint. Dedicated rental cleanup retains its ten-minute deadline;
the shared pool's old environment override does not control these rentals.

Applied migration: `20261217162029_account_gpu_for_every_render.sql`. Verified
service-role-only, invoker access. 23 focused tests cover owner isolation,
same-account reuse, wallet holds, failed funding rollback, dispatch conversion,
no shared fallback, legacy compatibility and the existing idle lifecycle.

## Speech-budget preflight and local timing repairs — 2026-12-17

`director-speech-preflight.ts` budgets the source before the initial Director
call. It separates scene headings and labels untagged prose as unclassified so
timing hints cannot silently turn visual instructions into speech. Existing
audio-first narration beats bypass these hints. The Director receives the
original source as well as the hints and remains responsible for visual planning
and narrator/speaker assignment.

`repairStoryDialoguePlan` no longer makes an AI request: it splits overflowing
clips using `splitStorySpeech` and validates the merged output. Each speech part
retains its original tag, tag attributes, language prefix and source-tag index,
preventing a later speaker from being inserted into the first speaker's slot.
This fixes `<n>` narration failing a splitter that previously only handled
`<d>`. Unrelated clip prompts remain intact; split clips retain the original
visual setup, so this is a timing correction rather than a fresh creative shot
breakdown. Review action continuity where a complex action spans several parts.

Verification: 39 focused tests pass, including one-model-request planning and
zero-provider-request timing repair. Replaying the exact failed Weporta response
locally produced 12 valid clips from 10 with exact speech preservation in about
43 ms. No production project was rewritten during that replay. The production
retry remains the end-to-end verification. `Director request timing` records
action, retry type, response ID and duration, without the creator's text.

## Standard GPU performance floor — 2026-12-17, raised 2026-12-18

`applyRenderHostLimits(query, profile)` sets Standard's `total_flops >= 40`
(`STANDARD_RENDER_MIN_TFLOPS`) for recruitment, market snapshots and dedicated
quotes. The 2026-12-17 floor of 35 admitted RTX 3090s, which ran a live clip at
about 170 s per step against 76 s on an RTX 4090, so it was raised back to 40.
At 40 the market still offered RTX 4090s from $0.51/h on 2026-12-18.

`workerQualityFilters` (`../vast-startup-policy.ts`) now requires Vast reliability
of at least 0.95, down from 0.99, for render and tool GPUs. On 2026-12-18 no
datacenter offer passed every rule at 0.99 or at either TFLOPS floor.
`vast-host-ranking.ts` still sorts by whole-percentage reliability before price.
`WORKER_MIN_RELIABILITY` is set outright, not combined with the worker group's saved
search: the group still stored `reliability >= 0.99`, and taking the higher of the two
kept 0.99 for render quotes and recruitment. Enhanced preserves its existing performance filter.
Recruitment preference comparisons include the performance floor so a policy
change is persisted even when the chosen machine stays the same, so the live
Standard worker group returns to 40 at its next recruitment. No GPU was rented
for either change.

## Suggested image progress — 2026-12-15

`reference-auto-generate.ts` changes suggestions only through the `comfyTR_update_suggested_reference` RPC, one atomic update per suggestion. Do not read `suggested_references`, edit it and write it back: parallel images lose each other's changes. `savedSuggestionSchema` (`../director-contract.ts`) strips progress fields from Director input, while the model's output stays strict. Before saving a single-clip update, `director-jobs.ts` reloads the clip's current suggestions so a finished image is not added back. `suggestionProgress` (`../reference-suggestions.ts`) treats "generating" as failed after five minutes or without a start time.

## Wrong-scene check — 2026-12-15

`reviseResultMatchesTarget` in `../studio-model.ts` rejects a revision that covers another clip's distinctive words by 0.30 more than its own. On 150 stored responses, wrong scenes led by 0.44 or more and correct ones by at most 0.16. `runDirector` retries a rejection once with repair `"different-scene"` and logs `Director returned another clip` with the response ID. The ID is also in `comfyTR_generation_usage.external_id`, so a suspected false alarm can be compared with the stored response.

## Dialogue retry — 2026-12-15

For a story clip revision, `runDirector` retries once with repair `"dialogue"` when the result does not match the words quoted in the brief (`quotedSpeech` in `../clip-dialogue.ts`). Each mismatch logs `Director dialogue mismatch` with its response ID.

## Silent-scene voice cues — 2026-12-15

`hasUnscriptedVoiceCue` (`../clip-dialogue.ts`) ignores negated speech. `runDirector` retries a visual-only clip once, then parses with `softenVoiceCues`, which runs `withoutVoiceCues` before the final check. Each flagged response logs `Director voice cue found` with its response ID.

## GPU host selection — 2026-12-14

- `applyRenderHostLimits` (`../vast-startup-policy.ts`) sets `datacenter = true`, `dph_total <= 1`, `cpu_ram >= 64000`, `storage_cost <= 0.60` and `inet_down_cost <= 0.012` on every render offer search in `vast-render.ts`. That covers shared recruitment, the shared estimate and Dedicated quotes. Results are filtered again with `isDatacenterOffer`. These replace the worker group's $0.50, 96 GB, $0.35 and $0.004 values.
- `rankVastOffers` order: unresolved fault last, then verified (tier >= 2) first, then cheapest `dph_total`. Proof, retained volumes, startup medians and reliability only break ties.
- `vast-host-history.ts` adds `comfyTR_vast_worker_recovery` rows from the last 7 days with host-fault reasons (`VAST_HOST_FAULT_REASONS`) as startup faults.
- `vast-worker-recovery.ts`: a `handoff_undelivered` intent ignores the mid-dispatch guard and the original-job match, and returns `remove` instead of `recovered` when the worker is idle.
- `shared-queue-estimate.ts`: an overrunning clip ahead shows "Any minute now" and still counts the clips behind it.
- Persistent volumes are off: `vastModelVolumesEnabled()` (`../vast-model-volume-policy.ts`) returns false while `PERSISTENT_VOLUMES.enabled` is false. Enrollment then returns `disabled`, `loadVastModelVolumes` returns no volumes, model preparation is off, and recruitment and Dedicated rentals use temporary disk. Volume tests set `PERSISTENT_VOLUMES.enabled = true` for their own run.

## Narration extraction, sound clean-up — 2026-12-14

`narration-extraction-cache.ts` exports `stableNarrationExtraction(owner, project, story, extract, store?)`. One prompt keeps one saved extraction, so the narration estimate and the approved purchase use identical words. A create-only write settles concurrent requests on the first saved result.

`sound-eviction.ts` exports `makeRoomForGeneratedSounds(owner, room)`, called before reserving ElevenLabs narration (`narration-audio.ts`), ElevenLabs audio (`/api/elevenlabs/audio`) and dialogue lines (`dialogue-jobs.ts`, room = turns left). `sound-paths.ts` lists every stored object of a sound (`soundObjectPaths`) and now owns `soundUploadPaths`.

## Render callback error classification — 2026-12-13

`callback-errors.ts` exports `classifyCallbackError` and `callbackErrorResponse`. The render complete and fail routes use it so a transient database failure returns 503 and is retried by the worker, while invalid input (400) and stale attempts (409) stop. The logged entry keeps the original Postgres code and message.

## Speaker mapping and GPU compatibility

Speaker mapping uses `gpt-5.4-mini` with one fallback to `gpt-4.1-mini` only for HTTP 404 with `model_not_found`. Other errors use the job retry policy. Check `speaker_mapping_request_failed` for model, provider status and code. The mapping fallback never calls ElevenLabs directly.

The tool pool checks driver support for CUDA 12.8 at search and selection. The existing $0.35/hour and 16 GB limits still apply. The market filter and local offer check allow SM 80, 86, 89, 90 and 120. SM 120 workers require the new CUDA health signal. Older workers can only handle SM 80 through 90 on the allowlist. New workers run a CUDA probe before becoming ready. The separate story render pool retains its own filters.

## Shared queue timing and tool uploads

The shared queue RPC controls admission. For display, `vast-queue-order.ts` caches the median of up to 20 recent completed non-rental Vast renders for one minute. It measures from worker start to completion, falling back to positive runtime measurements. It subtracts elapsed active work once, excludes setup and falls back to the RPC estimate if the timing lookup fails. Queue order and billing are independent of the estimate.

`tool-video-registration.ts` verifies ownership and full source size before saving the selected interval. Direct routing requires the worker health flag `section_support` for enhancements and descriptions longer than 300 seconds. An incompatible worker can finish existing work and retire under the normal idle policy.

## GPU routing and idle cleanup

Shared Vast renders take one turn per account across projects. Dedicated workers are scoped to a rental and can serve that account across projects. The allocator checks eligible offers for a compatible model volume, rechecks the rate and attachment at allocation, and caps Standard offers at $0.50/hour. Fast datacenter offers are capped at $1.25/hour.

Idle billing for a dedicated rental ends after at most 10 minutes. The next cleanup sweep destroys the GPU instance and leaves its independent model volume available for reuse. Model storage has a $5 monthly limit per volume and a $35 monthly limit across volumes. The shared pool’s cleanup override is independent of the dedicated rental deadline.

## Story planning, timing repair and render duration — 2026-12-09

Story planning jobs call the Director with a seven-minute deadline. The
worker extends its own lease to eight minutes before starting the request, with
time left for validation and publication. Recovery uses the same job path.

`director-contract.ts` checks the complete plan against the speech budget.
For an over-budget story clip, the app partitions the approved lines and
gives the Director speech markers to use while revising the staging. The app
restores the exact words and generates the H3 headings from structured section
fields. The complete plan is validated again before publication.

`render-workflow.ts` and the render submission route set new story targets to
11 seconds. Validated clips earlier in a take reuse the existing motion cache.
Narration keeps its planned duration and audio timing.

## Saving converted character dialogue — 2026-12-09

`dialogue-jobs.ts` uses the compiled script for the exact wording, worker or
Scribe timestamps for each original speech window, and Eleven v4 for
performance. FFmpeg measures the take and uses `atempo` to fit it before
persisting each track. A fresh leased pass calls `applyClipDialogue`. That pass uses the current clip source and
edit revision, carries forward subtitles, trims and sound placements, and
commits the mixed video through `comfyTR_commit_video_edit`. A revision conflict
retries against the newest edit with the existing audio assets. A superseded
render is skipped. If automatic save exhausts its retries, ready tracks stay
available in Sounds. Mix retries use no ElevenLabs credits.

## Background narration planning — 2026-11-03

Create clip plan + narration extracts the speech and requests credit consent before queueing durable, owner-scoped work. After the background confirmation the browser may close. Server jobs reuse saved narration, compile and validate the plan, then atomically replace clips; returning to the project reloads the server result. The existing one-minute Director cron recovers queued/expired jobs. Two leased attempts and a shared three-job default cap bound recovery alongside clip revisions. Unknown audio outcomes are not repurchased automatically.

Planning preserves newer project edits, reference ownership and active renders. An older tab cannot delete newly saved background clips. Recovery metadata and job inputs are service-only; authenticated users can read only their status receipts. Applied migration versions: `20261103080149`, `20261103080300`, `20261103080502`. Focused tests cover disconnected completion, duplicate admission, stale tokens, changed edits, atomic rollback, shared concurrency and stale-tab saves. Live SQL smoke checks were rolled back without generating paid media. Browser-extension end-to-end testing was unavailable in this session.

## Lightsail processor handoff (2026-11-01)

Selected host: `ubuntu@18.130.60.168` (`deriv_backend`, London), shown with 1 GB RAM, 2 vCPUs and 40 GB SSD. Installation has **not** been performed; this assistant's workspace could not reach SSH. The coding agent already has VPS access. Follow the [Lightsail deployment guide](../../../../fastapi_video_procrossing_backend/LIGHTSAIL_DEPLOYMENT.md) and [coding-agent prompt](../../../../fastapi_video_procrossing_backend/CODING_AGENT_PROMPT.md). Adapt the backend's default 3 GB worker limit before using this 1 GB host. Deploy and verify in isolation; production routing remains unchanged until cutover work is explicitly requested.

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

## Browser render alerts — 2026-11-01

Render alerts consume the studio's existing render status polling on the client.
There are no additional server requests, database tables, worker changes or push
credentials. The opt-in notification service worker only displays alerts and
handles same-origin project navigation; it has no fetch or push listener. Keep
the app open for delivery. Browser settings and bounded delivery receipts remain
local to each account/browser. Raw error diagnostics are excluded from alerts.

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

## Current server policy — 2026-10-31

See [Current platform status](../../../docs/current-platform-status.md) for the
consolidated behavior and operational handoff. Older dated sections retain
historical settings and do not override this policy.

- `vast-render.ts` raises recruitment `cpu_ram.gte` to at least 96000, preserves
  higher requirements, and carries that constraint into retained-volume quotes.
  The RAM field participates in preference comparison so the saved group updates
  even when its chosen machine/mount has not changed.
- Ranking v6 gives explicit verification priority over cache and storage price;
  a datacenter flag alone is not verification. Unresolved startup faults remain
  last, and managed recruitment refuses a selected unresolved-fault host.
- `vast-managed-volume-worker.ts` detects explicit pre-start Docker invalid-port
  errors under the profile lease. It protects assigned renders, rechecks identity,
  records failures before cleanup, removes only the GPU and bounds recovery to
  three failures per hour. Separate model volumes remain owned. Recent failed
  machines cannot be rented again merely because ranking history is unavailable.
- Offer selection receives the freshly leased inventory instead of making a
  redundant third account listing. Required retained-host quote failures defer
  rather than silently buying fresh storage; audit details identify checked and
  quoted machines. Inventory GETs have one short 429 backoff, not mutation replay.
- `vast-liveness-policy.ts` detects ten minutes without either heartbeat or
  progress independently of stage timeouts. `failStalledVastJob` uses the existing
  atomic unchanged-job settlement to preserve a racing completion/heartbeat and
  release the failed render's reserved credit. A provider container being running
  is not evidence that its Python renderer is alive. This is not automatic
  reassignment of an already assigned render.

Public narration is now implemented for all authenticated users; private voice
management/design/cloning and music generation remain owner-only. Existing GPU
launch and wallet rules are unchanged. No schema or worker image change is needed.
**Do not run agent-triggered paid generation or rentals during the owner's pause.**

### Narration services

- `narration-extraction.ts` validates exact ordered source spans for both engines;
  missing/ambiguous speech stops planning. `narration-plan.ts` checks project
  ownership/current story before any extraction call and enforces exact words.
- `narration-audio.ts` buys one timestamped v4 recording with pinned-skill delivery
  cues. Word alignment is checked; raw audio/timing and a private manifest permit
  recovery without replaying uncertain purchases. Saved ready assets are reused
  before provider availability checks. Narrator JSON holds engine/voice/placement.
- `narration-catalog.ts` exposes premade voices plus explicit
  `ELEVENLABS_PUBLIC_VOICE_IDS` entries, never arbitrary private recordings.
- `elevenlabs-budget.ts` uses conditional R2 writes at
  `audio/elevenlabs-platform-credit-state.json` for shared reservations, accounting
  for provider usage, settled costs and unresolved operations. Keep the object
  private. `ELEVENLABS_CREDIT_RESERVE` defaults to 1000. Confirmed rejects release
  holds; ambiguous outcomes do not expire/replay automatically. Billing/auth
  failures disable purchasing globally for five minutes before rechecking.
- `/api/narration/catalog` returns safe availability; `/api/narration/clips/[id]`
  validates ownership, source manifest and exact current narration. Updates require
  explicit same-origin confirmation. Unchanged speech/voice reuses its shared
  recording; a transient playback/manifest failure does not authorize a new purchase.
- `apply-narration.ts` automatically applies the approved source segment after
  render completion and before advancing a story. It mutes the native soundtrack,
  retains originals and uses existing compare-and-set video-edit commits. Tail-only
  delivery copies video and encodes audio, avoiding a full video re-encode. Retry
  repairs delivery and resumes story advancement without another render/TTS call.

Clip planning uses ten-second shots trimmed to actual narration. Explicit edited
clips can use 10/15 seconds; too-long audio gives a duration/split error. Previously
saved audio remains playable and usable when purchasing is unavailable. Neither
client JSON nor the catalogue is trusted to authorize rendering or spending.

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

`POST /api/elevenlabs/narration-prompt` verifies project ownership, reads story
context, and prepares Eleven v4 delivery cues through the Director. Word-index
insertion validation preserves the complete original script. Private cached cue
sets are written conditionally and reused across reloads. No ElevenLabs audio is
generated by preparing or previewing the delivery prompt. The voices route also
accepts `platform-design`; it resolves the description server-side, then persists
the selected provider ID with its platform source ID. Only v4/v4 Turbo narration
models are accepted; payloads allow Stability and Similarity and reject SSML.

## ElevenLabs routes — 2026-10-31

`GET /api/elevenlabs` returns safe configuration/subscription/voice/model details
for the verified owner. `POST /api/elevenlabs/audio` generates bounded music or a
project-owned narration track; a strict schema requires explicit charge consent.
`POST /api/elevenlabs/voices` supports design, load saved previews, save a selected
candidate, or a bounded multipart instant clone with consent. All provider
mutations require the authenticated owner and same origin. Keys and raw provider
errors never reach the client. Paid operations are not retried automatically.

Existing `comfyTR_background_sounds` reservations serialize library quotas.
Generated filenames identify music or the narration's project; the sound list
accepts `projectId`, and the video edit API enforces narration scope before any
media download. A narration placement mutes the entire native track. The original
video and continuity source remain untouched. Ready assets are reused; raw paid
responses retained after interrupted processing can be normalized without another
generation. Abandoned-upload cleanup preserves unconfirmed paid reservations.

Existing private voice rows retain `elevenlabs:` version-1 provider state in their
provider-job field; the `vast:` state machine never advances them. Voice Design
previews can be reopened from the private voice card without paying again. Saving
claims the row before provider mutation and persists the returned voice ID before
sample conversion. Deleting a mapped, app-created voice also removes its provider
voice to release the slot; failure preserves the local mapping. Existing ElevenLabs
voices can be selected for narration without creating another clone.

## Model-storage checker — 2026-10-25

The owner-selected R2 source is stored as the safe `state.source` provider/prefix
pair. The claimed row's state supplies the preference; saves preserve it even
on provider failures, and strip extra configuration fields. Other cloud
connections cannot replace it. R2 checks report
`waiting_for_r2_transfer_support`, and owner Admin includes the safe source pair.
No worker downloader/provider behavior is changed by this selection.

The follow-up cloud-copy trial supplied documented Rclone endpoint/session
flags. Rclone outside Vast could read R2, but Vast's initial source-size step
still failed. Ordinary local upload to the volume was also rejected. No GPU-free
import is verified; the support draft under `docs/handoffs/` remains unsent.

The live R2 trial retained the smallest model at
`Workers_source_model/loras/h3-realism-people-t2v-i2v-r2v.safetensors` with a
verified SHA-256. Vast's S3 copy command was accepted but its asynchronous log
failed with `InvalidAccessKeyId`; a native `r2` provider request was rejected.
Do not treat command acceptance or a registered connection as a completed copy.
The temporary 1 GB volume/connection were deleted, the shared ledger returned to
$0 commitment, and no GPU was started. Safe evidence is in
`frontend/docs/performance/vast-r2-transfer-test-2026-10-25.json` and owner Admin.

`vast-model-preparation.ts` owns the enabled ten-minute storage-preflight path.
It reads the private `comfyTR_vast_model_preparation` singleton, conditionally
claims its own lease, enforces persistent cadence and reads owned volumes,
cloud connections and the shared $35 budget. Its lock does not compete with
render recovery or financial allocation. Only safe counts/status are persisted;
provider connection credentials never enter logs or public responses.

This is the source-setup gate, not a model-copy implementation. No connected
source currently exists. The checker reports `waiting_for_cloud_connection`, or
`waiting_for_model_source` when a supported connection exists but model source
and standalone-copy validation remain outstanding. It cannot purchase storage,
copy files, activate endpoints or wake GPUs. Those actions must not be inferred
from an enabled checker or an existing cloud connection. Owner Admin exposes
the latest state and process log. The old standby supervisor is preserved but
is no longer imported by the external cron route. Migration
`20261025184917_comfytr_vast_model_preparation_checker.sql` is service-only with RLS.

## Persistent Vast model volumes — 2026-10-25

`vast-model-volumes.ts` reads account-owned volume inventory. `vast-model-volume-policy.ts` validates enrollment
labels against exact machine/fidelity/size, rejects occupied/ambiguous storage and
preserves quoted launch arguments while changing only the managed mount/disk
options. `vast-volume-enrollment.ts` coordinates demand-only creation and operator
enrollment through one leased `comfyTR_vast_volume_budget` row. Its durable state
counts every owned persistent volume, retained worker disk and unconfirmed request against $35 over
744 hours. `vast-volume-budget.ts` handles conservative pricing, reservations and
identity reconciliation. Unknown prices/missing confirmations never free money
for another request. Migration `20261025164523_comfytr_vast_volume_budget.sql`
keeps the ledger service-only with RLS; no timer or image rebuild is needed.

Recruitment puts eligible retained models before render proof. It separately requests
40 GB container quotes for those machines, applies existing caps/exclusions and
atomically pairs the selected machine filter with the matching mount. Existing
workers and their mounts remain intact; overflow can use another free volume.
Fallback, inventory failures and
failed-host recovery restore full model disks without carrying a volume onto a
different machine. Foreign mount configurations keep their original bindings.
Provider inventory owns the volume-to-machine mapping; the ledger also retains
identity/pricing for uncertain or missing contracts. Shared budget and separate
storage prices appear in owner Admin and safe recruitment audits. Instance deletion
never calls the volume DELETE API. Trial Standard volume `57688686` on machine
`150941` was explicitly cancelled by the owner on 2026-10-25 at 18:08 UTC before
model population or GPU funding. Confirmed provider deletion was reconciled
under the shared lease; the ledger now records $0 committed and recruitment
has no model-volume mount. No GPU was rented for enrollment or cancellation.

The 2026-10-29 retention repair also accounts for legacy stopped instance disks.
`parkVastModelInstances` shares the volume allocator's lease and protects only
already enrolled legacy caches during migration. New caches use independent
model volumes; idle container deletion never calls the volume DELETE API.
A final identity, lease
and active-render check precedes provider mutations; unknown inventory/prices
defer changes. Complete paginated instance inventory includes other stopped disks
in accounting. A retained disk keeps its commitment while running or missing;
provider disappearance alone cannot authorize fresh spending. Cleanup reports
retained, destroyed and deferred IDs separately. This does not populate separate
volumes or enable the suspended GPU standby supervisor.
Idle parking explicitly suspends native autoscaling. During actual render demand,
only enrolled contracts still present on the account contribute to the native
cold-worker floor, capped at the existing pool ceiling. Unavailable inventory
preserves the previous cold floor instead of silently dropping it. After handoff,
native scale-to-zero has a 15-minute margin beyond the app's one-hour warm window
so periodic cleanup can retain the disk first. Missing cached contracts never
contribute a proactive replacement floor.

New workers require a separate model volume by default. Only actual unmet worker demand can allocate a missing volume before routing.
Inspection/standby never allocates; starting workers already covering demand
prevent repeated purchases. A stopped endpoint below its activation funding
floor cannot buy empty storage. Up to five eligible hosts can be checked when
storage is unsupported or too expensive. Missing/uncertain storage or exhausted
budget prevents new GPU activation instead of falling back to local models.
Covered demand and inspection preserve existing bindings without purchases.
Failed-host exclusion keeps an unavailable mounted host pinned and excluded until
real demand chooses another volume, preventing native unmounted recruitment.
Only an explicit `VAST_REQUIRE_MODEL_VOLUME=false` operator override permits the
older instance-local recruitment path; production defaults to requiring volumes.

## Vast recruitment ranking — 2026-10-25

Ranking version 5 adds actual persistent-volume pricing ahead of proof, startup
timing and GPU hourly cost, after unresolved-fault avoidance and cache reuse.
`quoteVastModelStorage` reads eligible-host volume offers without allocating them;
owned caches use their actual storage rate. Quotes use required model-volume size
and 744-hour projections, not temporary container size. Required-volume recruitment
excludes missing prices. Audits include `model_volume_monthly_usd` separately from
container storage. Enrollment still revalidates provider price and the global
budget under its lease. Covered demand does not repeatedly quote or buy storage.

`vast-host-ranking.ts` interprets completed delivery proof and safe operational
events, while `vast-host-history.ts` reads server-only history across all retained
records, paginated by ID in pages of 200 completed jobs and 500 relevant events.
These are page sizes, not lifetime totals. Recruitment
retains its per-endpoint minute cache, existing hardware/price/exclusion filters,
Enhanced's verified-first fallback and live-worker protections. After retained
volume preference, proven machines get
priority without seven-day/thirty-day tiers; unresolved startup faults can override
proof regardless of age. A later completed render resolves the fault, not a 24-hour
expiry. Old valid timing and wake evidence remain in the ranking.
Provider/API failures and passive occupancy hints are not hardware fault evidence.

For proven candidates, measured cold-start medians precede cost comparisons.
`vast_startup_timing` records exact instance/machine identity and either provider
allocation-to-handoff or same-instance demand-resume-to-handoff. Only completed
videos contribute timings. Samples are deduplicated by instance/cycle, fresh starts
and wakes stay separate, and unknown/legacy queue-inclusive timings are not zero.
`recruitment_ranked` events expose safe reasons and metrics in existing owner Admin.
The disabled GPU standby supervisor, one-hour warm window and demand recovery remain intact.

## Background sounds and video edits — 2026-10-24

The private sound library and saved video mixes are separate from GPU generation.
`background-sounds.ts` enforces upload ownership/lifecycle and issues scoped
one-hour playback capabilities. `normalize-background-audio.ts` decodes bounded
uploads into immutable stereo AAC; `video-storage.ts` supports bounded media
reads and correctly signed GET/HEAD streaming. Same-origin 3 MiB upload parts and
same-origin playback avoid requiring bucket CORS. Sound bytes stay in R2.

`edit-video.ts` processes the untouched original, cut plan and up to twenty sound
placements with CPU FFmpeg. Placement timing follows the edited timeline. Each
sound has its own source offset, duration, volume and linear fades; mixing keeps
the original audio at unity gain. Source/revision compare-and-swap and sound row
locks prevent stale saves and dangling references after concurrent deletion.
`edited-merge-plan.ts` and cleanup fingerprints retain the saved mix, including
sound-only edits, in full-story exports. Original motion remains the source for
continued generation. These features require no worker image or GPU restart.

The frontend now groups cuts under Trim and timing/volume/fades under Sounds,
with a fixed preview during editing and a separately scrolling controls panel.
These presentation changes retain the same authenticated API and database
contract. See [frontend behavior and limits](../../../README.md#background-sounds--2026-10-24)
and [sound API routes](../../app/api/README.md#background-sounds--2026-10-24).

## Cold standby replacement policy — 2026-10-24

See the current policy and schedules at the top of [frontend README](../../../README.md).
Existing sleeping Standard workers are inspected without GPU wake or capacity writes.
An unambiguous unavailable observation of the exact GPU triggers fresh confirmation
and replacement within the same check, under the maintenance two-per-hour and
two-per-UTC-day budget. Unknown evidence
preserves the cache. A durable intent, fresh availability and idle/lease checks,
old-host exclusion, and individually confirmed deletion precede recruitment.
Crash retries reuse the charged intent and original preparation deadline. The new
worker prepares its image/models, explicitly sleeps after authenticated idle
readiness, and becomes the target of subsequent ten-minute checks.
Budget receipts return allowance once for cancelled/unattempted removal. A durable
may-have-started marker prevents refunds after an uncertain DELETE, and individual
absence is required to commit an omitted-list-row replacement. Provider failures
include safe HTTP/operation diagnostics. Final marketplace confirmation is separate
from cheap repeated lease/render-admission checks to avoid redundant API reads.
Cached files use constrained stopped-instance listing; gross provider charges and
sampled standby estimates are separate in owner Operational history.

Real render demand shares the startup lease but has an independent durable
`state.demandReplacementBudget` (`scope: "demand"`), limited to two replacements
per hourly recovery window without the maintenance UTC-day cap. A wake cycle has
a three-minute deadline from its first request and at most three wake calls spaced
at least 60 seconds apart. After that deadline, repeated fresh stopped observations
can qualify replacement even when no wake request was accepted. Failed calls no
longer reset the clock. Unknown provider observations cannot authorize removal.

Demand removal uses the same reservation/refund guarantees, failed-host exclusion
and durable pre-DELETE marker. Fresh list and individual-instance checks must agree
on identity and stopped state. Final lease/admission checks protect dispatchers,
assigned renders and live jobs whose assigned worker identity is unknown. DELETE
acceptance records `worker_removal_requested`; an individually confirmed missing
contract is required before `worker_removed` and fresh recruitment. Crash retries
reuse the original receipt and preparation deadline. Existing 60-minute queue and
90-minute allocated-startup deadlines, worker ceilings and price caps remain.
`lastReplacementCheckAt` and pending `lastPreflightAt` persist one-minute retry
backoff across dispatchers. The authenticated route's selected worker travels
separately from the signed grant and is saved directly in assignment metadata;
an optional later provider lookup cannot lose that identity to a rate limit.

Vast's Scheduling tooltip is generic text derived from read-only instance fields;
it is not fresh occupancy proof and was not added as a new deletion signal.
Preparation is 90 minutes without an active-worker floor. The legacy Supabase cleanup
fallback is offset to `2-59/5 * * * *`; cronjob.com standby remains `*/10 * * * *`.
External cron Authorization-header behavior is unchanged. No Next.js interval,
schema migration, environment variable or worker image is introduced.
These notes supersede older schedules, preparation limits and standby descriptions below.

# Server modules

## Unresolved reference handles — 2026-10-29

`reference-mentions.ts` provides shared quote-aware tokenization and actionable
errors for missing, ambiguous and unattached image handles. Read-only briefs
and the editor use the same resolution rules; only an attached, unambiguous
image receives a found style. Quoted captions, watermarks and speech stay literal.
Prompt compilation, workflow assembly, full-story readiness and render admission
reject unresolved handles. The render route checks saved text against active,
owner-scoped project images before reserving credits or dispatching a worker.
Reference-inventory failures defer rendering instead of treating tags as valid.

## Narration compilation and readiness — 2026-10-29

Narration plans and revisions cannot be accepted without compiled spoken lines.
Shared narration validation runs in output parsing, workflow assembly, story
readiness and render admission. Voice selection alone does not establish readiness.
The UI distinguishes missing compiled speech from a missing voice, explains how
caption words differ from voiceover, and offers an edit action. Corrected narration
does not keep displaying the obsolete empty-narration failure from an older run.
Explicit narrator speech can coexist with no on-screen dialogue; an explicit ban
on speech/human voice still requires clarification. Requested narration and repeated
on-screen captions must preserve the supplied spoken wording and order.

## Avoid redundant endpoint activation — 2026-10-23

Only stopped/suspended pools receive `endpoint_state: active`. Ordinary capacity or
idle-timeout updates to an active pool omit activation: Vast returned HTTP 403
`insufficient_credit` for redundant activation below its $5 activation minimum even
with a paid GPU already running. See the latest handoff follow-up for clip 3 evidence.

## Latest operations and unresolved handoff — 2026-10-23

Local follow-up: the historical test job reached assignment and sampling on worker
57366796 and completed without error at 12:15:56 UTC. Startup parsing now
returns `handoff` for ready markers, and the watchdog preserves it across unavailable
logs only on the same instance. Dispatch maps safe health/auth/profile/protocol/busy
diagnostic categories to indeterminate handoff progress. No worker restart is needed.

The [full handoff](../../../../docs/handoffs/2026-10-23-narration-references-vast.md) contains the current test job, timestamped worker changes and next debugging steps. `vast-render.ts` explicitly activates stopped/suspended endpoints and sets `max_workers` from submitted demand up to the configured ceiling, with `cold_workers=0`. `vast-dispatch.ts` counts queued/running Vast jobs (including borrowed worker assignments), and stores safe `vast_handoff_diagnostic` evidence when a worker cannot accept a signed grant. Borrowing Enhanced does not wake/resize that pool. These app-only changes do not establish a completed render: investigate production HTTPS health/auth and why a ready worker was replaced. Queued workers now receive a bounded two-hour idle window; normal post-render idle sleep is restored after assignment when the pool has no other queued jobs. This removes a policy conflict but does not prove the previous termination cause.

## Current Vast operations — 2026-10-11

Standard recruitment now uses a **$0.40/hour cap**, **32 GB minimum system RAM**, and the **cheapest matching offer across verified and unverified hosts**. Existing active workers are retained. Authenticated renders require a real signed Vast task grant; image startup replacement follows observed progress, with earlier replacement for repeated registry failures. These frontend changes do not require a worker image rebuild. Successful live rendering still needs verification.

See [current settings, recovery thresholds and image-size audit](../../../docs/performance/vast-operations-2026-10-11.md) for implementation details and limits. This update supersedes older Standard price/recruitment statements below; prior rollout records remain historical.

## Render reliability repair — 2026-10-10

Production rollout is complete: application commit `acf8e95` is Ready on www.clipweave.xyz; GitHub worker build 38091425781 succeeded for `vast-5548469`, digest `sha256:2cd2d3550ed8a389aba8785701ed410531aba1d5a7c9755b9745665a9ad00d12`. Standard group 48221 uses template `684bc8a1c67c5a5b41531dbd0c030344`; Enhanced group 50229 uses `2cc6dc883409ba558bf43c754ca9b3a2`. Caps remain $0.30/hour and $0.80/hour. Rollout found zero active renders and zero existing workers. See `docs/performance/vast-liveness-rollout-2026-10-10.json`. Frontend reliability/workflow tests, TypeScript and focused lint passed; Python ran 16 tests with two optional local dependency/media skips, and the published image build passed. Production rejects an invalid heartbeat token. The SQL race test was rolled back. Paid long-render validation remains outstanding.


The iPhone/Safari horizontal-chain fix is confirmed working by the owner and is retained unchanged. The historical failure investigation below remains useful evidence; the old GPU is now absent, so its state at the two failure timestamps cannot be reconstructed.

The application now uses individual-instance confirmation instead of treating absence from an account listing as a crash. Confirmed stopped state requires two minutes of confirmation and no recent progress/heartbeat. Authenticated worker health can identify the active job and veto a stop classification. Provider failures and missing records are ambiguous. A locked conditional failure RPC checks the latest progress update and heartbeat before using the existing exactly-once refund transaction. Failure evidence records the reason, instance, observation time, stop confirmation, last progress/heartbeat and stage. Terminal or freshly updated jobs cannot be failed by stale polls.

Workers report liveness every 30 seconds independently of real stage/step progress, with best-effort retry on subsequent iterations. Heartbeats never advance the progress bar. Quiet-stage limits are 15 minutes starting, 25 loading, 10 sampling, 20 finishing and 15 saving; a frozen stage can fail even with heartbeats. An assigned render has a 90-minute absolute deadline. Reasons distinguish confirmed worker stop, missing activity, frozen stage and absolute deadline. Waiting-for-capacity policy is unchanged. Direct capacity sessions last two hours and are closed after rendering; delivery tokens last two hours and upload URLs six hours. These changes preserve the user's 15-minute idle sleep/30-minute idle destruction policy.

Migration `20261010221811_comfyTR_render_liveness.sql` adds `heartbeat_at` and the restricted conditional failure RPC. It was applied to production and exercised inside a rolled-back transaction for stale progress, heartbeat races and repeated settlement; no user data changes from that test remain. Worker heartbeats and the longer capacity session require the new image; the application alone cannot change existing containers. A paid render beyond 30 minutes has not been run as validation.


> Workspace layout and setup: [Project structure and second-system setup](../../../docs/project-structure/README.md).

Code here runs only on the server (most files import `server-only`). None of
it may be imported into a client component: several modules read the Supabase
service key, the Vast API key or R2 credentials.

## Rendering on Vast

| Module | Responsibility |
| --- | --- |
| vast-render.ts | Vast API client for the Standard INT8 and Enhanced BF16 endpoint pools: profile-aware endpoint capacity, one-shot routing, render sessions, routed-worker cost details, marketplace snapshots, profile availability, and parking all configured video pools. |
| `story-runner.ts` | Server-driven full-story runs. `nextStoryStep` decides the next action; `driveStoryRun` submits the next clip by building its workflow with `assembleH3Workflow` and calling `POST /api/renders` signed as the owner. Called on run start, from the completion and failure callbacks, and from the page's advance request. |
| `internal-render.ts` | Short-lived HMAC signatures that let the server call the render route on an owner's behalf, and `renderActor`, which resolves a request to either a signed server call or a signed-in user. |
| `vast-dispatch.ts` (stall rule) | `failStalledVastJob` uses stage-specific deadlines, separate heartbeats, confirmed-stop grace and an atomic conditional refund; used by status polls and the five-minute Supabase cleanup. |
| `render-delivery.ts` | One-use tokens that authenticate worker callbacks (`progress`, `complete`, `fail`) for one job and upload path. |
| `render-submission.ts` | Retries saving an accepted job without ever resubmitting GPU work. |
| `render-auth.ts` | Verifies a Supabase bearer token with `auth.getClaims()` and returns a user-scoped RLS client plus the verified account id, email and display name. With asymmetric Supabase signing it uses cached JWKS keys rather than `/auth/v1/user` per API request. |
| `vast-voice.ts` | Qwen voice generation on Vast (endpoint `clipweave-qwen-voice`, template 741526). Both platform and private voices use this provider, and their attempts appear in owner analytics with cost marked unknown until billing data is available. Each status poll from the voice library asks the router for a worker; the first poll that gets one claims the voice and runs it with a synchronous request after responding. |
| `vast-dispatch.ts` | The hand-off of queued jobs to workers: `dispatchVastJob` (one atomic attempt), `keepDispatching` (a timed retry loop) and `dispatchUntilAssigned` (self-renewing across invocations until the job is assigned), plus `prepareRenderDelivery`, which creates each job's upload URL and signed callbacks. |

## Storage

| Module | Responsibility |
| --- | --- |
| `video-storage.ts` | Private R2 media storage: signed reference, audio and video reads, uploads, deletes, listings, and queued render payloads under `dispatch/`. The root media prefixes are `references/`, `audio/` and `videos/`. Render submission receives only owned R2 paths, then the server verifies, downloads and encodes each reference for the worker payload. This avoids browser CORS reads and Vercel request-body limits. |
| `video-cleanup.ts` | Deletes replaced clip videos and out-of-date merged exports, immediately after a change or in the hourly sweep. |
| `merge-video.ts` | CPU FFmpeg concatenation for merged exports. |
| `runpod-volume.ts` | Signed reads and trims of the older RunPod Network Volume cache. |

## Money

| Module | Responsibility |
| --- | --- |
| `billing-access.ts` | The owner account's exemption from render charges. |
| `render-pricing.ts`, `gpu-pricing.ts` | Configured rates used for RunPod render pricing and GPU cost estimates. Vast renders use the host price recorded at hand-off instead. |
| `generation-usage.ts` | Records provider usage and estimated cost for `/admin`. |
| `flutterwave-config.ts`, `korapay-config.ts` | Test/live key selection for each payment provider (Flutterwave is the one in use). |
| `exchange-rate.ts` | Live USD to NGN rate for top-ups, cached for an hour. |

## Other

| Module | Responsibility |
| --- | --- |
| `admin.ts` | Service-role Supabase client. |
| `director.ts` | The OpenAI request behind `POST /api/director`, with up to 24 planned clips per request. |
| `voice-tags.ts` | Searchable tags generated from platform and private voice descriptions. |

## Vast cleanup scheduling — 2026-10-05

Supabase Cron in `general_db` now owns the active `clipweave-vast-cleanup`
job (`*/5 * * * *`). It uses `pg_cron` and `pg_net` to send a GET request to
`https://www.clipweave.xyz/api/cron/vast-cleanup`, with a 60-second HTTP timeout.
The schedule was verified active and a test request returned HTTP 200.

The route refunds abandoned queues after one hour, fails/refunds stalled jobs,
restarts waiting dispatch chains, and parks both Vast endpoints, then destroys their idle workers after
`VAST_COLD_WORKER_IDLE_MINUTES` (default 120 minutes). The five-minute interval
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

## Media and loading update — 10 October 2026

- Video, image and audio playback uses permanent public URLs. Configure
  `NEXT_PUBLIC_VIDEO_R2_PUBLIC_URL` and `NEXT_PUBLIC_MEDIA_R2_PUBLIC_URL` before
  deploying; both are configured locally and in Vercel's three environments.
- Project and summary loading no longer signs each video. Reference image URLs
  resolve locally, without per-image `/api/reference-media` requests. Director
  input validation accepts the configured public reference-media domain.
- Voice previews, upload responses, Director jobs and story runs resolve public
  media URLs. Upload signatures and mutation/ownership checks remain enforced.
- The account reference library is reused across project navigation. Local
  uploads, edits and deletions update the cache; reload fetches fresh data.
- Public media includes personal voice samples. Keep dispatch payloads excluded
  by the storage/CDN configuration. Public download CORS remains a host setup
  requirement; playback and download behavior are distinct checks.
- Tests for URL construction and private dispatch-key rejection pass; TypeScript
  passes. The local audit showed substantial development-server variability;
  production measurements are recorded separately and must not be inferred from
  local HTML response times.

These notes supersede older signed-preview descriptions in this document.

### Production performance verification

The 10 October public-media/reference-cache release is live. Production returned
200 for all 45 route/API probes. Admin analytics remained slowest at
2.54–3.30 seconds; wallet took 0.78–1.62 seconds. Browser checks confirmed
public video playback, clip switching and populated reference-library navigation.
See `docs/performance/production-audit-2026-10-10.md` for measurement limits and
remaining work. No paid generation was initiated by this audit.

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

Worker model progress supports both the newer Hub callback API and the older ComfyUI Hub progress context, including parallel HTTP/Xet transfers. Legacy worker download logs still show the model-download phase without invented percentages. The image build checks that its installed Hub exposes a supported progress API. The first image attempt was rolled back after live validation found an unsupported callback argument; the compatibility build is the rollout target.

Final startup rollout: Vast image vast-2656188, pinned to sha256:9f39e9d4e18dfb94288b332fc3b3b8d4c88e2af744290f599edb1fd6b3db4170, passed its cloud image build and is configured on both video worker groups. Price caps remain Standard $0.30/hour and Enhanced $0.80/hour. No active render jobs or video worker instances remained at final verification. New instances use this image. No paid video was generated for validation. Startup/model percentages refresh from cached pool observations approximately once per minute; phases can be skipped when already cached. See docs/performance/vast-startup-rollout-2026-10-10.json for the deployment record.

## Brief and generation prompt agreement — 2026-10-10

The Director saves its readable brief and technical prompt as a pair. Plain recompiles preserve the title without restoring the obsolete brief over the compiled description. Spoken dialogue must appear verbatim in both versions and in the same order. Silent source briefs cannot import dialogue from neighbouring clips. Camera and timing detail may be richer in the technical prompt, while scene actions, speakers, references and audio must agree. Dialogue validation blocks inconsistent stored prompts before rendering and stops full-story readiness at the first mismatch. Such clips show a review warning and a recompile action. Semantic visual agreement remains a Director instruction rather than a complete automated proof.

The Cold Open Applause and One Job prompts were repaired in the saved project: clip 1 contains only applause and nonverbal reactions, with fading applause carried into clip 2; clip 2 contains Mia's reprimand followed by Kai's production-value reply exactly once. Both keep the room and character references. Repairs use the existing transactional Director completion path, preserving prompt history and marking later clips for continuity review. Existing video files are unchanged until regeneration. No worker image rebuild or database schema migration is required.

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
