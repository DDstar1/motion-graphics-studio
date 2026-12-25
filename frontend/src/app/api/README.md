Last updated: 2026-12-23

## Starter credit before wallet reads and GPU funding — 2026-12-18

`GET /api/wallet` now ensures an eligible new account's one-time ₦3,000 credit
before reading the balance. Authoritative Auth metadata and the existing live
NGN/USD quote are supplied server-side to a service-only, atomic grant RPC.
Temporary starter-credit/rate failures return 503, not a false authentication
failure. Rental quotes and automatic GPU funding independently ensure the same
grant. Duplicate requests and rate changes cannot issue it again. See migration
`20261218015627_starter_credit_for_new_users.sql`; deploy it before the website.

## ElevenLabs audio and a full library — 2026-12-14

`POST /api/elevenlabs/audio` frees the oldest unused ElevenLabs narration and dialogue recordings before reserving a library slot when the library is full. `DELETE /api/background-sounds/{id}` is unchanged and still refuses sounds used by video edits.

## Video to Prompt and Video Enhance uploads

Use `/api/describe/videos` or `/api/video-enhance/videos`. POST the video metadata and full file size in `bytes`, PUT the complete file to the returned upload URL, then PATCH the same metadata with `videoId`. The server verifies the stored size before registration. A missing or mismatched upload returns HTTP 409 with `UPLOAD_INCOMPLETE`. A temporary storage check failure returns 503.

`startSeconds` is the offset in the original file. `duration` is the selected length in seconds, up to 600 for descriptions or 300 for enhancement. Job submission checks the source before requesting a worker. Both immediate and deferred submissions use the saved interval.

The tool dispatcher signs the callback again on handoff using the queued job ID and current server secret. It skips a stored payload if the job IDs disagree. A CUDA kernel incompatibility leaves the uploaded video and selected range available for retry.

## Free renders and dedicated GPU rentals

Submitting a Vast clip through `POST /api/renders` joins the shared queue by default. Polling the render returns the number of generations ahead and a start estimate when timing data is available.

For queued clips, progress includes `queue_ahead`, `queue_wait_seconds`, and `queue_after_setup`. When the last field is true, the estimate excludes setup. Otherwise count down from the estimate timestamp in `updated_at`. An unknown or expired estimate must not be displayed as zero.

`POST /api/gpu-rentals` with `action: "quote"` reads the current offer and wallet requirement. The clip or story submission accepts the confirmed `rentalId`. To upgrade an already queued clip, use the `attach` action with its job ID. The `release` action lets the current clip finish and returns pending work to the free queue. `GET /api/gpu-rentals` returns the signed-in account’s active or releasing rental.

## Render callback errors — 2026-12-13

`POST /api/renders/complete` and `POST /api/renders/fail` return JSON `{ error, code }`. Status 400 means invalid input or a Postgres data error (classes 22, 23, 42). Status 409 means a stale attempt (`STALE_*` or `P0001`). Any other failure returns 503, and the worker retries the same upload. Supabase returns errors as plain objects, so they are classified by `code` and `message`, not `instanceof Error`.

## Published ElevenLabs skill — 2026-10-31

The source-linked `skills/elevenlabs-audio` skill is uploaded to the OpenAI project
associated with `CHATGPT_KEY` as immutable version 1. Its receipt records the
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

# API routes

## Model-storage checker — 2026-10-25

`GET /api/cron/vast-standby` is enabled for storage preflight and returns
`{status, mode: "model_storage", interval_minutes: 10, message}` with no-store
headers. Use the existing URL from external cron every ten minutes without
Authorization headers. It does not call the old GPU standby supervisor.
`waiting_for_cloud_connection`, `waiting_for_model_source`,
`waiting_for_r2_transfer_support`, `checking` and
`recent` use HTTP 200; explicitly disabled checks use 410; unverifiable provider
or database state uses 503. No provider inventory or financial details are public.

The source connection/model bucket and tested standalone-copy integration are
still outstanding. This path currently monitors that gate and cannot start
copies, buy volumes or wake/rent GPUs. Owner-only `GET /api/admin/vast-standby`
includes `model_preparation` alongside the budget and process logs, after the
existing owner check. Storage remains capped at $35/month and idle at one hour.
The 2026-10-25 manual R2 trial staged one checksum-verified model under
`Workers_source_model/`, but Vast's accepted copy failed asynchronously with
`InvalidAccessKeyId`. Test resources were deleted; no automated R2 integration
was enabled. The process log records the trial outcome.
The owner's R2 preference is persisted and takes priority over other cloud
connections. Admin `model_preparation.source` contains only its safe provider
and prefix. Its current status is `waiting_for_r2_transfer_support`; provider
outages preserve that selection. Follow-up Rclone/local-upload attempts failed
and were cleaned up; no paid GPU-preparation fallback was enabled.

## Vast volume budget and on-demand storage — 2026-10-25

Owner-only `GET /api/admin/vast-standby` now includes `model_volume_budget`:
availability plus the shared $35 limit, 744-hour projection, pending reservations
and remaining allowance. Existing owner authentication runs before storage or
budget reads. This financial summary is independent of the history-period filter.
Actual render demand may create a missing model volume through the global leased
ledger before worker launch; unsupported or over-budget storage uses the normal
worker disk. Inspection and cron cannot allocate volumes. The standby route
now runs storage preflight as described above, superseding the historical October
24 GPU cron behavior below; idle remains one hour. No public storage-allocation API exists.

## Cold worker render recovery — 2026-10-24

The existing render dispatch/status flow wakes retained Vast capacity for actual
submitted jobs. A wake cycle keeps its original three-minute deadline, with at
most three requests spaced at least 60 seconds apart. Repeated fresh stopped
observations can qualify replacement after that deadline even when Vast accepted
none of the wake requests; failed requests no longer restart the retry cycle.
Provider lookup failures do not count as confirmation that a worker is stopped.

Demand wake replacement uses the independent durable `demandReplacementBudget`,
limited to two replacements per hourly recovery window. Background standby and
startup maintenance keep their two-per-hour and two-per-UTC-day allowance. A
shared lease, fresh provider/job checks, receipt-backed deletion intent, failed-host
exclusion and individually confirmed removal protect assigned/live jobs and
precede fresh recruitment. A live job with unknown worker identity protects the
pool. The original 60-minute queue and 90-minute allocated-startup deadlines and
existing failure/refund behavior remain in force.
Replacement attempts retain one-minute retry markers across invocations.
Authenticated routing preserves the selected worker in saved assignment metadata
without modifying the signed provider grant or requiring another identity lookup.

`GET /api/cron/vast-standby` remains a passive ten-minute external cron check;
ordinary observations do not wake the retained worker. Cron Authorization headers
and route authentication are unchanged, and no continuous Next.js timer is added.
Vast's derived Scheduling warning is not an independent occupancy measurement or
a newly added application deletion signal. No API contract, schema migration,
new environment variable or GPU image change is required. See the
[current standby policy and cron URLs](../../../README.md#cold-vast-standby-and-replacement--2026-10-24).

## Background sounds — 2026-10-24

All library writes require the account bearer token and same-origin request.

The live editor uses **Trim** and **Sounds** tabs. Sounds combines placement,
volume and fades; switching tabs preserves drafts. During editing, the preview
stays above the tabs while the active controls panel scrolls. These UI changes
use the existing edit payload and do not add a GPU render or new API contract.

| Route | Purpose |
| --- | --- |
| `GET /api/background-sounds` | List up to 100 owned ready sounds with scoped preview links. |
| `POST /api/background-sounds` | Reserve a private upload (25 MiB maximum); returns `soundId`, `uploadMode: chunks`, `chunkSize` and same-origin `uploadUrl`. |
| `PUT /api/background-sounds/[soundId]/chunks?index=N` | Upload one exact expected part, at most 3 MiB; ownership, pending state, index, expiry and streamed size are checked. |
| `POST /api/background-sounds/[soundId]/complete` | Claim the upload, reassemble bounded parts, decode/validate and normalize to immutable AAC. |
| `GET/PATCH/DELETE /api/background-sounds/[soundId]` | Preview details, rename or remove an owned sound. Saved edit references block deletion. |
| `GET/HEAD /api/background-sounds/[soundId]/audio` | Stream the owned ready asset using a one-hour owner/sound/expiry HMAC capability; supports a single byte range. |
| `POST /api/videos/edit` | Save cuts and optional `backgroundSounds` placements; explicit empty arrays reset both. Omission preserves existing sound settings for older clients. |

Sound placement fields are `id`, `soundId`, `start`, `sourceOffset`, `duration`,
`volume`, `fadeIn`, and `fadeOut`; seconds refer to the final edited timeline and
volume is 0–1. Unique sound inputs total at most 64 MiB per video. No client-supplied media URLs or R2 paths select sound inputs.
Save uses CPU FFmpeg, preserves original audio gain, and commits through the
existing service-only source/revision compare-and-swap RPC. Full-story export and
cleanup fingerprints include sound settings and the saved mixed output.

## Render reliability repair — 2026-10-10

Production rollout is complete: application commit `acf8e95` is Ready on www.clipweave.xyz; GitHub worker build 38091425781 succeeded for `vast-5548469`, digest `sha256:2cd2d3550ed8a389aba8785701ed410531aba1d5a7c9755b9745665a9ad00d12`. Standard group 48221 uses template `684bc8a1c67c5a5b41531dbd0c030344`; Enhanced group 50229 uses `2cc6dc883409ba558bf43c754ca9b3a2`. Caps remain $0.30/hour and $0.80/hour. Rollout found zero active renders and zero existing workers. See `docs/performance/vast-liveness-rollout-2026-10-10.json`. Frontend reliability/workflow tests, TypeScript and focused lint passed; Python ran 16 tests with two optional local dependency/media skips, and the published image build passed. Production rejects an invalid heartbeat token. The SQL race test was rolled back. Paid long-render validation remains outstanding.


The iPhone/Safari horizontal-chain fix is confirmed working by the owner and is retained unchanged. The historical failure investigation below remains useful evidence; the old GPU is now absent, so its state at the two failure timestamps cannot be reconstructed.

The application now uses individual-instance confirmation instead of treating absence from an account listing as a crash. Confirmed stopped state requires two minutes of confirmation and no recent progress/heartbeat. Authenticated worker health can identify the active job and veto a stop classification. Provider failures and missing records are ambiguous. A locked conditional failure RPC checks the latest progress update and heartbeat before using the existing exactly-once refund transaction. Failure evidence records the reason, instance, observation time, stop confirmation, last progress/heartbeat and stage. Terminal or freshly updated jobs cannot be failed by stale polls.

Workers report liveness every 30 seconds independently of real stage/step progress, with best-effort retry on subsequent iterations. Heartbeats never advance the progress bar. Quiet-stage limits are 15 minutes starting, 25 loading, 10 sampling, 20 finishing and 15 saving; a frozen stage can fail even with heartbeats. An assigned render has a 90-minute absolute deadline. Reasons distinguish confirmed worker stop, missing activity, frozen stage and absolute deadline. Waiting-for-capacity policy is unchanged. Direct capacity sessions last two hours and are closed after rendering; delivery tokens last two hours and upload URLs six hours. These changes preserve the user's 15-minute idle sleep/30-minute idle destruction policy.

Migration `20261010221811_comfyTR_render_liveness.sql` adds `heartbeat_at` and the restricted conditional failure RPC. It was applied to production and exercised inside a rolled-back transaction for stale progress, heartbeat races and repeated settlement; no user data changes from that test remain. Worker heartbeats and the longer capacity session require the new image; the application alone cannot change existing containers. A paid render beyond 30 minutes has not been run as validation.


> Workspace layout and setup: [Project structure and second-system setup](../../../docs/project-structure/README.md).

Every route runs on the Node.js runtime. "User" routes require a Supabase
bearer token (`Authorization: Bearer <access token>`) and, for writes, a
same-origin request. Worker callbacks are authenticated by a one-use delivery
token instead. Server modules they rely on are described in
[`src/lib/server/README.md`](../../lib/server/README.md).

## Rendering

| Route | Caller | Purpose |
| --- | --- | --- |
| `POST /api/renders` | User, or the server signed as the owner | Validate the workflow (15 steps; High is refused while paused), resolve owned private R2 reference paths server-side, check that $0.50 is available and reserve it, then queue the render. On Vast the payload is stored in R2, the GPU market is recorded, and the job is handed to a worker when one is ready. |
| `GET /api/renders?jobId=` | User | Poll a job. For Vast jobs each poll also tries the hand-off, times out stale queues and fails a started job whose worker has reported nothing for 10 minutes (refunded); for RunPod it reads status and ingests results. |
| `POST /api/renders/dispatch` | The server only (signed) | Continue handing a queued Vast job to a worker in a fresh invocation; see `dispatchUntilAssigned`. Unsigned calls get 401. |
| `POST /api/renders/progress` | Worker | Record the render stage and sampling step in `comfyTR_render_jobs.progress`. Never moves a job backwards. |
| `POST /api/renders/complete` | Worker | Publish the uploaded video, settle the charge, delete replaced videos and old exports, and advance a full-story run. |
| `POST /api/renders/fail` | Worker | Mark a Vast job failed, refund it, and end a full-story run that was waiting on it. |
| `POST /api/clips/regenerate` | User | Reset a clip and its later continuations to draft. Their videos stay until a replacement render finishes. |
| `GET/POST /api/story-runs` | User | Read, start, advance or stop a full-story run. Clips are submitted by the server (`story-runner.ts`); the page only follows the active job. |

## Projects and media

| Route | Caller | Purpose |
| --- | --- | --- |
| `POST /api/director` | User | Plan up to 60 clips or revise one clip with the H3 Director model. Reference images may be legacy Supabase URLs or signed URLs from the configured private R2 endpoint. |
| `GET/POST /api/projects/merge` | User | Merge each validated chain's final video into one private MP4 export (CPU FFmpeg, stream copy) and return a signed download URL; an unchanged project reuses its saved export. The Studio's single Merge button downloads the result. |
| `DELETE /api/projects` | User | Delete a project and its videos. |
| `GET /api/reference-media` | User | Return a permanent public R2 URL for an owned reference image or voice sample. Add `download=1` to stream an owned image through the authenticated app for internal clients. Render submission sends only owned R2 paths, which the server resolves after request validation. |
| `GET /api/videos/[assetId]` | User | Stream an older Network Volume-backed video. |
| `GET /api/platform-voices`, `GET /api/platform-voices/[voiceId]` | User | Platform voice catalogue for assigning character voices. |

## Showcase examples

| Route | Caller | Purpose |
| --- | --- | --- |
| `POST /api/showcase/seed` | Signed-in user | Creates any missing account-owned copies of published examples. It is idempotent and runs when Studio loads. |
| `POST /api/showcase/open` | Signed-in user | Ensures and returns one requested landing-page example copy for Open studio. |
| `GET /api/showcase/preview` | Visitor | Returns a signed, curated landing-page preview URL without exposing an R2 object path. `clip=0` selects the full merged story; `clip=1` through `6` select individual Kyoto clips. |
| `POST /api/showcase/publish` | Owner | Marks an owner-managed example source as published so future account seeding can use it. |

## Motion graphics

| Route | Caller | Purpose |
| --- | --- | --- |
| `GET /api/motion-graphics/state` | User | Current narration, plan, versions, and `freeMotionRendersRemaining` count. |
| `POST /api/motion-graphics/prepare` | User | Submit narration and voice; generates TTS and creative plan. |
| `POST /api/motion-graphics/render` | User | Generate Remotion source and queue a render. Checks free renders first (3 per user via `comfyTR_free_motion_claims`), then charges ₦500 from wallet. Supports `animateScenes`, `generateSceneImages`, `fromVersionId`. |
| `POST /api/motion-graphics/extract-narration` | User | Extract narration text from a brief. |

## Wallet and payments

Paid generation is always enabled. `isPaidGenerationEnabled()` returns `true`
unconditionally. Users get 8 free story clip renders and 3 free motion graphics
renders, then pay fixed prices from their wallet: ₦100 per standard clip,
₦200 per fast clip, ₦500 per motion graphics render. Clip jobs store a
`fixed_charge_cents` column so the GPU rental settlement charges the flat rate
instead of computing GPU time. Payment callbacks can resolve earlier
transactions in either mode.


| Route | Caller | Purpose |
| --- | --- | --- |
| `GET /api/wallet` | User | Wallet balance, reservations, billing mode and admin capability. |
| `GET/POST /api/payments/flutterwave` | User | Start a Flutterwave top-up when billing is enabled. |
| `GET /api/payments/flutterwave/complete` | Flutterwave redirect | Return from checkout. |
| `POST /api/payments/flutterwave/webhook` | Flutterwave | Verify and credit a payment. |
| `GET/POST /api/payments/korapay`, `POST /api/payments/korapay/webhook` | Korapay | Older provider; still deployed but not used by the UI. |

## Owner administration

| Route | Caller | Purpose |
| --- | --- | --- |
| `GET/POST /api/admin/analytics` | Owner | Activity, video and voice generation records (with Vast machine details where available) and cost estimates for `/admin`; `POST {reset}` sets or clears the analytics start time. |
| `GET/POST /api/admin/payment-mode` | Owner | Switch payment providers between test and live mode. |
| `GET /api/admin/access` | Anyone | 204 for the owner, 404 for everyone else; the admin pages show a 404 page unless it returns 204. |
| `GET/POST /api/admin/voices`, `GET/PATCH /api/admin/voices/[voiceId]` | Owner | Manage the platform voice catalogue. The list also shows personal voices for owner review; GET detail returns a signed preview for either scope. Generation uses Vast; status polls drive the Vast worker. |

## Scheduled

Vast cleanup runs every five minutes through Supabase Cron. Both routes also
run hourly from `.github/workflows/vast-cold-worker-cleanup.yml`. They are
open unless `CRON_SECRET` is set, in which case they require
`Authorization: Bearer <CRON_SECRET>`.

| Route | Purpose |
| --- | --- |
| `GET /api/cron/vast-cleanup` | Refund Vast jobs that never got a worker within an hour, fail and refund started jobs silent for 10 minutes, and after two idle hours park the endpoint and destroy its workers. |
| `GET /api/cron/video-cleanup` | Delete replaced clip videos and out-of-date exports that an immediate delete missed. |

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

### Production performance verification

The 10 October public-media/reference-cache release is live. Production returned
200 for all 45 route/API probes. Admin analytics remained slowest at
2.54–3.30 seconds; wallet took 0.78–1.62 seconds. Browser checks confirmed
public video playback, clip switching and populated reference-library navigation.
See `docs/performance/production-audit-2026-10-10.md` for measurement limits and
remaining work. No paid generation was initiated by this audit.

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
