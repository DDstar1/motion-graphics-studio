# ClipWeave — book-to-video studio
Last updated: 2026-12-05

## Render reliability repair — 2026-10-10

Production rollout is complete: application commit `acf8e95` is Ready on www.clipweave.xyz; GitHub worker build 38091425781 succeeded for `vast-5548469`, digest `sha256:2cd2d3550ed8a389aba8785701ed410531aba1d5a7c9755b9745665a9ad00d12`. Standard group 48221 uses template `684bc8a1c67c5a5b41531dbd0c030344`; Enhanced group 50229 uses `2cc6dc883409ba558bf43c754ca9b3a2`. Caps remain $0.30/hour and $0.80/hour. Rollout found zero active renders and zero existing workers. See `docs/performance/vast-liveness-rollout-2026-10-10.json`. Frontend reliability/workflow tests, TypeScript and focused lint passed; Python ran 16 tests with two optional local dependency/media skips, and the published image build passed. Production rejects an invalid heartbeat token. The SQL race test was rolled back. Paid long-render validation remains outstanding.


The iPhone/Safari horizontal-chain fix is confirmed working by the owner and is retained unchanged. The historical failure investigation below remains useful evidence; the old GPU is now absent, so its state at the two failure timestamps cannot be reconstructed.

The application now uses individual-instance confirmation instead of treating absence from an account listing as a crash. Confirmed stopped state requires two minutes of confirmation and no recent progress/heartbeat. Authenticated worker health can identify the active job and veto a stop classification. Provider failures and missing records are ambiguous. A locked conditional failure RPC checks the latest progress update and heartbeat before using the existing exactly-once refund transaction. Failure evidence records the reason, instance, observation time, stop confirmation, last progress/heartbeat and stage. Terminal or freshly updated jobs cannot be failed by stale polls.

Workers report liveness every 30 seconds independently of real stage/step progress, with best-effort retry on subsequent iterations. Heartbeats never advance the progress bar. Quiet-stage limits are 15 minutes starting, 25 loading, 10 sampling, 20 finishing and 15 saving; a frozen stage can fail even with heartbeats. An assigned render has a 90-minute absolute deadline. Reasons distinguish confirmed worker stop, missing activity, frozen stage and absolute deadline. Waiting-for-capacity policy is unchanged. Direct capacity sessions last two hours and are closed after rendering; delivery tokens last two hours and upload URLs six hours. These changes preserve the user's 15-minute idle sleep/30-minute idle destruction policy.

Migration `20261010221811_comfyTR_render_liveness.sql` adds `heartbeat_at` and the restricted conditional failure RPC. It was applied to production and exercised inside a rolled-back transaction for stale progress, heartbeat races and repeated settlement; no user data changes from that test remain. Worker heartbeats and the longer capacity session require the new image; the application alone cannot change existing containers. A paid render beyond 30 minutes has not been run as validation.


> Workspace layout and setup: [Project structure and second-system setup](../project-structure/README.md).

## Current state — 2026-09-30 (launch prep)

Video generation opens on **6 October 2026** (23:00 UTC on 5 October, midnight
in Lagos). Details are in `frontend/README.md` ("Changes on 2026-09-30").

- **Pricing and the launch offer.** Every ClipWeave account joins the waitlist
  automatically on sign-in, so every account pays the waitlist rate until
  **1 November 2026** (offer ends `2026-11-02T00:00:00Z`): GPU time for the
  render and any cold start, plus a 3-cent fee instead of the normal 10 cents.
  Accounts that referred 5 new accounts pay no fee in that window. Landing
  prices are approximate (about $0.08 GPU per clip at ~N1,345/$):

  | | 10-second clip | 1-minute video |
  |---|---|---|
  | Normal (until Nov 1) | about N150 ($0.11) | about N900 ($0.66) |
  | Invite 5 friends | about N110 ($0.08) | about N650 ($0.50) |
  | After Nov 1 | about N240 ($0.18) | |

  The figures are text in `frontend/src/lib/landing-pricing.ts`; update them
  whenever `VAST_PROFIT_CENTS` or `VAST_WAITLIST_PROFIT_CENTS` change. The
  "20% off for the first 10 customers" claim was removed: pricing never
  applied it.
- **Referrals.** Every account has a link (`/?ref=<code>`) and a `/referrals`
  page (share buttons, progress to 5, people who joined with masked emails).
  A friend counts when they create a new account after opening the link.
  The page ends with ready-made WhatsApp status templates (pictures plus
  captions containing the viewer's link) in a full-width swipeable row.
- **Waitlist requires an account.** Signed-out visitors are asked to sign in;
  the anonymous email-only join is closed.
- **Landing layout.** A side-by-side price card replaces the price sentences
  in the hero and on `/referrals`; Contact and Referrals use the homepage
  navigation; the how-it-works heading pins below the sticky nav, and on phones
  the step cards start 20px below it.
- **The Light Still On** showcase is rendered (copied from a render made in a
  non-admin account on 2026-09-29), so all landing example previews play. The
  examples carousel is a custom stacked-cards component, not Swiper.
- **Shared database.** `general_db` also serves the trades and gadget apps.
  All three copy every new signup into their own user table, so
  `comfyTR_custom_users` includes non-ClipWeave accounts and ClipWeave signups
  appear in the other apps' tables. Changing that is the owner's decision.

## Mobile clip sequence — 2026-09-28

The full-story action now follows the Studio story heading with a 12 px gap on
narrow screens. The edge-to-edge sticky sequence scales from 100% to 50% over
132 px of scrolling. Each clip carries a 15 px, high-contrast index badge in
the card's top-left corner so the order stays legible as the sequence shrinks.
The rail is outside the narrow layout's grid, so its transform-compensation
width does not widen the detail editor or shift either surface sideways.
Workspace **Projects** and **Reference library** are anchors, so standard
clicks navigate in-app while modified clicks can open either destination in a
new tab.

Director requires an opening state for visible characters in new cuts: their
position, orientation, gaze, emotion, and first action. It applies this both
to the readable scene brief and the compiled H3 prompt while keeping image
references focused on identity and appearance.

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

This handoff copy mirrors the active project state: direct project routes,
fixed project quality/frame settings, suggested-reference resolution,
chain-aware rendering and validated-chain CPU FFmpeg exports are implemented.
The shared ClipWeave mark is used throughout the web experience and the applied
analytics migration backs `/admin` with server-only cost tracking.

**Correction, same day.** Duration/Render did not actually stack at desktop as
previously stated — the rule was scoped to a mobile-only query. Fixed by
reusing mobile's layout unscoped, so desktop and mobile now render identically
(55px label, 160px column shared by the select and lock icon, note hidden
everywhere). The validated-clip footer's Regenerate/Next-clip buttons got the
same fix and now stack full width at every viewport. A CSS specificity bug
along the way — a generic `.editor-footer > div` rule outranking the intended
`.editor-footer-actions` grid rule — caused the buttons to render overlapping
before it was traced and fixed. Verified live by measuring rendered element
positions, not by eye. This changes only presentation, not rendering behavior,
clip duration, render-profile locks, or saved values. Targeted type/lint and
live CSS-layout checks passed.

**Later the same day:** three more fixes, each found by direct user testing.
(1) Every reason Generate/Validate can be disabled is now shown as red text
above the button instead of only one of eight conditions ever explaining
itself — a real user hit a silent case and asked why. (2) The regenerate
confirmation button now shows a spinner while its API call and project reload
are in flight, and clicking a disabled button shakes the reason text instead
of doing nothing — both needed dropping the native `disabled` attribute for
`aria-disabled` plus a manual click guard, since a truly disabled button never
fires `onClick`. (3) The description textarea now highlights `@mentions`
green (matched, with a small thumbnail) or red (unmatched) live while typing,
via a mirror-overlay `<div>` behind a transparent textarea. A user screenshot
caught a real bug in this: the thumbnail's original left-of-word placement
landed on top of whatever word preceded the mention on the same line — fixed
by floating it above instead, since horizontal placement can't reserve space
without desyncing the overlay's line-wrapping from the real textarea's.
**That fix has not yet been re-verified live** in the browser. See the root
README for the full account. TypeScript and targeted ESLint passed; no paid
provider request was needed.

**Later the same day — Creem removed, Korapay added.** Creem is deleted
entirely (`frontend/src/app/api/payments/creem/` and its `checkoutCreem` UI
path), replaced by Korapay Standard Checkout: a client-initiated flow
(`window.Korapay.initialize()`) via new `frontend/src/app/api/payments/korapay/
route.ts` and `.../korapay/webhook/route.ts`. The webhook verifies Korapay's
HMAC-SHA256 signature over the `data` object and credits the wallet through a
new `comfyTR_credit_payment(uuid, text, jsonb)` overload that records the raw
NGN payload for audit, since there's no shared currency to cross-check against
the wallet's USD cents. Migration
[20260916000001_comfyTR_korapay_payments.sql](../../../supabase/migrations/20260916000001_comfyTR_korapay_payments.sql)
is written but **not applied** to the linked database yet, and no sandbox
`KORAPAY_*` keys exist in any env file. The amount-unit assumption (major
units, not kobo) is inferred from Korapay's example payloads, not confirmed —
verify against a real sandbox charge before trusting it in production.

Confirmed from Korapay's docs, not built: **USD collection via Virtual Bank
Accounts** and **USDT/USDC stablecoin collection** (SOL/ETH/TRX networks via a
Customer Wallet API; settlement currency unconfirmed). Also raised, not
decided: switching the wallet from USD-cents to a "1 NGN = 1 token" model,
which would require changing `comfyTR_wallets`' hard `currency = 'USD'`
constraint — a real schema change, pending the user's decision. See
`frontend/README.md` for the full account.

**Later still.** Korapay env vars split into `_TEST`/`_LIVE` pairs; which is
active is a database row (`comfyTR_payment_settings.korapay_mode`) an owner
flips from `/admin`, not an env var — migration
[20260916000002_comfyTR_payment_mode.sql](../../../supabase/migrations/20260916000002_comfyTR_payment_mode.sql)
adds that table and a per-transaction `payment_mode` column the webhook
verifies against. **Both Korapay migrations are now applied** to the linked
database, confirmed via `supabase migration list --linked`. A real bug was
found and fixed: checkout showed a generic "Checkout could not be started."
because Supabase's `PostgrestError` isn't a JavaScript `Error` instance, so
`error instanceof Error` missed it and hid the real cause — exactly what
happened before this migration was applied. Fixed with an `errorMessage()`
helper that also reads a plain object's `.message`. No sandbox/live Korapay
keys exist yet, so checkout still cannot complete.

**Later still.** Keys were added, but the real blocker was
`KORAPAY_NGN_PER_USD` still holding the literal placeholder text
`your_chosen_rate` (`Number(...)` on that is `NaN`). Per request, the static
rate is retired entirely: `exchange-rate.ts` fetches USD→NGN live; a feed
outage fails checkout closed rather than guessing.

**Later still.** The feed switched from a generic global rate to
abokidollar.com's Black Market Sell Rate (primary, no bot protection,
confirmed live) falling back to Nigeria Customs' gazetted rate (backup only —
it updates on a multi-week schedule) if Aboki fails. Western Union's own rate
API was checked and rejected: session-bound, behind Akamai bot detection, not
a public feed. The flat `KORAPAY_NGN_MARGIN` (₦300) has been removed per
request — no markup on top of the live rate anymore. A top-up preview token
count (`converted dollars × 10`, a relabeling of the same USD-cent credit, no
schema change) now shows in the wallet dialog. See `frontend/README.md` for
the full account.


## Current product state — 2026-09-13

This workspace handoff copy mirrors the root project state. ClipWeave now has
direct project URLs, fixed-per-project quality/frame settings, suggested versus
linked reference handling, chain-scoped rendering and validated-chain FFmpeg
exports. The owner-only `/admin` dashboard is backed by the applied analytics
migration, while net profit remains unavailable until all real operating costs
are reconciled.

The shared generated mark at
[../../public/brand/clipweave-mark.png](../../public/brand/clipweave-mark.png)
is used on landing, policy and Studio surfaces plus browser metadata. The current
local check passed 39 tests, TypeScript, targeted ESLint and responsive browser
loading without submitting a paid provider generation.


## Latest local state — 2026-09-12

This checkpoint supersedes historical push/build statements below. The latest
changes are in the local checkout; a new commit, push, and production deployment
have not been verified.

- Projects use `/studio/projects/[projectId]?tab=...`; the library uses
  `/studio/library`. Old hash links migrate. The sidebar loads project summaries,
  while clips and prompt history load only for the selected project.
- Project quality/aspect-ratio settings and suggested reference indicators are
  persisted. Missing suggested references must be resolved before rendering.
- Active clip cards show a spinner and **Generating**. Only connected clip
  groups share the green background; desktop spacing within a group is tighter.
- Validation waits for a successful database save before showing a lock. Earlier
  validation prerequisites are scoped to the current scene chain.
- Accepted render acknowledgements retry database saves without resubmitting to
  RunPod. Status polling retries transient failures; exhausted acknowledgement
  retries still require operator recovery.
- **Merge videos** joins the last cumulative video from each validated chain on
  the Next.js CPU using FFmpeg, avoiding duplicated continuation footage and a
  new GPU job. Preview/download and reload of the stored export are implemented.
- Live local verification: all four clips validated and survived reload; the
  merged result played at 19.783 seconds, 608×352 without a media error. The
  coordinating merge task reported 34 tests, ESLint, and production build passing.
  The later grouping-only edit passed targeted ESLint.

Production merge limits/FFmpeg packaging, ordinary customer billing, live Creem
payment, and unattended render reconciliation still need verification/work.
See the dated E2E report for detailed evidence and historical recovery incidents.

For the latest local browser test, job recovery, and outstanding checks, read the
[2026-09-12 live E2E retest](frontend/docs/e2e/2026-09-12-live-retest.md).
Its dated evidence supersedes earlier testing checkpoints below.

ClipWeave turns book scenes and video ideas into editable clip plans for MiniMax H3
Extender. The Next.js workspace, AI prompt backend, reference library and deployable
RunPod Serverless worker image, render pipeline and prepaid wallet are implemented.

**Historical push checkpoint: `bb21cfc` (not the latest local changes).** `frontend/` (`DDstar1/Comfy__Video_Creator`)
and `workers/video-render/` (`DDstar1/ComfyUI_MiniMax_H3_Extender`) are on `origin/main`
with everything this README describes: the render pipeline, the chain/cuts
model and render recovery. If `Comfy__Video_Creator` is wired to Vercel, that
push triggers a production deploy — confirm `RUNPOD_S3_VOLUME_ID` and
`RUNPOD_S3_REGION` are actually set there, alongside the existing
`RUNPOD_S3_STORAGE_*` credentials, or the volume-direct recovery path added
this session will fail in production even though it works locally.

## Scene cuts and render recovery — 2026-09-12, later the same day

Clips no longer have to be one continuous take per project. Each clip carries
`continuesPrevious`; a clip that does not continue starts a new chain with its
own `cache_namespace` and its own motion context, so a genuine scene change
cuts instead of morphing the previous subject into the new one. Validation and
render workflow assembly are scoped to a clip's own chain. The director sets
the flag from the story and is told to prefer a cut when unsure; the customer
can override it per clip. **Verified live**: a fresh project's plan correctly
marked two of its four beats as cuts and one as a continuation, matching the
story, and the resulting chains rendered with the right durations — a cut clip
came back at its own ~5s rather than the ~9.4s cumulative a wrongly-continued
clip produced earlier in the day.

Two more real bugs surfaced while proving this out, both fixed:

- **Results were only ingested while a tab kept polling.** A render that had
  already completed on RunPod (`executionTime` set, a video in its output)
  stayed `queued` forever in the database because nothing was reading its
  status. Polling is now resumable: on load, the app finds any of the user's
  jobs still in flight and re-attaches to them, and re-reads the session on
  every poll pass instead of capturing it once.
- **A stranded job permanently blocked its project.** The one-active-render
  lock has no timeout, and nothing could clear a job stuck mid-flight —
  `authenticated` only ever held `select, insert` on render jobs, and the
  existing `comfyTR_release_render` releases wallet credit, not job status.
  A new `comfyTR_abandon_render` function lets an owner release their own
  stranded job.

That led to a further discovery: a generation job's own RunPod `/status`
result is only queryable for roughly 30 minutes after completion — confirmed
live, a genuinely finished job 404'd once that window passed. The video
survives regardless, on the Network Volume, as an ordinary side effect of the
Extender's disk cache. Recovering it went through two iterations:

1. First, a worker job type (`input.fetch`) that reads the cached file and
   returns it like a normal render. Built pointing at the wrong file
   (`chain_*.preview.mp4`, which this workflow never writes) and initially
   verified against a mixed fleet before the corrected image had fully rolled
   out — worth remembering that a fix isn't proven until it's tested after
   the old workers have actually cycled out. Corrected to read
   `chain_*.final.video/ref2va_NNNN.<ext>`, the file that is always present,
   confirmed by listing the volume directly for both a validated and an
   unvalidated chain.
2. Then, a cheaper path for the common case: the Next.js server already holds
   RunPod S3 credentials, unused, in its environment. For a single-clip chain
   it now reads the volume directly over a signed request — no RunPod job, no
   GPU charge, no cold start. RunPod's S3 API does not support presigned URLs
   (verified: a correctly-signed query-string GET with no `Authorization`
   header returns 401), so this can only ever produce bytes on the server,
   never a link for the browser; a multi-clip chain, which needs ffmpeg to
   join its segments, still falls back to the worker.

Both recovery paths are verified live against the real volume, independently:
the worker's `input.fetch` completed and returned the expected file and byte
count, and the server's direct read (proven first with a standalone script
mirroring its exact logic, before trusting it in the route) downloaded the
same file and confirmed a valid MP4 signature on the bytes.

**Still not solved:** recovering a render that nobody ever polled at all — if
no browser opens the project before RunPod's own window closes, nothing
triggers recovery, worker-side or server-side. Closing that gap needs a
webhook or a server-side cron, both of which need service-role access this
deployment doesn't have configured.

## End-to-end test checkpoint — 2026-09-12

**Video generation works.** Two clips of the Red Signal fixture rendered, stored
and played back. Clip 1: 5.167 s, 608×352, with audio, 4 m 51 s of GPU runtime.
Clip 2: 9.417 s in 5 m 23 s. Both live in the private `comfytr-generated-videos`
bucket at `<user>/<project>/<clip>/<asset>.mp4` behind signed URLs. Clip 1 is
validated and locked.

Clip 2's output is **cumulative** — it contains clip 1 plus the new footage,
minus the seam trim. That is the proof the H3 disk cache reused validated clip 1
as motion context across two separate jobs on different workers, which is exactly
what the per-project cache isolation exists to enable. Note that Final Decode
returns the whole chain, not the newest clip alone.

Seven defects were fixed to get here. Each was hidden behind the previous one:

1. `APIError.request_id` renamed to `requestID` in the OpenAI v7 SDK — type
   checking failed, so nothing could deploy.
2. The director parsed `response.output_text`, which concatenates **every**
   assistant message. When the model answered once before consulting the skill
   and again afterwards, parsing saw `{…}{…}` and threw. Only the final message
   is authoritative.
3. `class_type: "String"` came from a third-party pack absent from the worker
   image; replaced with ComfyUI's built-in `PrimitiveStringMultiline`.
4. The server-side node allowlist still listed `String`, rejecting the new node
   before it reached RunPod. The allowlist has to move with the workflow builder.
5. `MiniMaxH3MotionContextDiskFinalDecode` requires an `autoplay` input; API
   format does not apply widget defaults the way the UI does.
6. **The models were never at `/runpod-volume/models`.** The Pod setup installs
   ComfyUI onto the volume, so the weights live at `runpod-slim/ComfyUI/models`.
   A Pod mounts at `/workspace` and finds them; Serverless mounts at
   `/runpod-volume` and did not. Fixed by appending an `extra_model_paths` entry
   in the image rather than moving ~52 GB onto a volume with ~30 GB free. Two
   documented filenames were also wrong: the text encoder is `int8`, not `int4`,
   and the Turbo LoRA has no `(1)` suffix.
7. **The autosave destroyed project data.** `onAuthStateChange` hands back a new
   user object on every token refresh or tab focus; effects keyed on that object
   re-ran the project load and replaced local state with the database, silently
   discarding edits that had not finished saving. Separately the reference sync
   deleted every link and re-inserted only when the selection was non-empty, so
   one save carrying an empty selection wiped a project's references. Both fixed.

The endpoint is now **pinned to an image digest** rather than the mutable
`runpod-latest` tag. Before pinning, the fleet was mixed — some workers ran the
old image and reported empty model lists while others succeeded, so identical
jobs failed at random. Future CI builds will not auto-deploy; roll out with
`runpodctl template update uoq6ryaqu6 --image <ref>`.

The original fixture, **Red Signal — Fracture — 20 second test**
(`b60e775c-2c0f-479d-a134-96575fa26bc2`), predates the chain model: its four
clips were planned before cuts existed, one clip's project could not be
deleted afterward because `comfyTR_wallet_ledger` holds a non-cascading
reference to its render jobs — an intentional immutability guarantee, and a
real product gap, since any project that has ever rendered can never be
deleted through the client today. A second fixture, **Red Signal — Fracture —
chain test** (`647b5ca1-17a1-48c6-9a3b-d0dd102100ab`), was created fresh with
the same story and references to verify chains: same four beats, same seven
references (Lyra, Tomas, Sayen, Wren, Infirmary, BaseCorridor, TrainingVault),
no project over 20 seconds.

The verified owner account has unlimited **platform** generation credit, enforced
server-side by `billing-access.ts`; other users get normal wallet reservations.
RunPod and OpenAI provider charges still apply. Every render so far has settled
at either `charged_cents: 0` (owner exemption) or the configured floor charge
(a volume-recovered render, billed for zero new GPU runtime), so the wallet's
reserve/settle/refund path is still unproven on a real charge.

Local testing runs against the configured remote Supabase, OpenAI and RunPod:
writes are real and inference is billable. No mock render has been substituted.

**Still unverified:** clips 3–4 and continuation past the first validated clip,
production OAuth, a live Creem payment, and the merge job. See the
[e2e runbook](frontend/docs/e2e/README.md).


## Current state

| Area | Implemented | Remaining / verification limit |
| --- | --- | --- |
| Next.js workspace | Public launch page, email/password and Google signup, masked waitlist at `/`; projects, story input, references and clip editor at `/studio`. The October 5, 2026 launch offer gives waitlist accounts approximately ₦100 per 10-second clip through November 1. | Local sign-in and the full clip flow verified; production OAuth still unverified |
| Supabase | Auth, public image library, account projects/clips/prompt versions, project references, masked waitlist and database clip locks | Verified live, including recovery after the autosave bug |
| AI director | Server-side Luna Responses request, uploaded H3 skill, live clip planning and revisions verified | Works; the open problem is planning quality, not plumbing — see the scene-cut note below |
| Prompt revisions | Readable description and H3 prompt updated together; history persists in Supabase; later drafts flagged for continuity review | Verified live on clips 1 and 2: revision increments, history persists, continuity flag clears |
| Clip validation | UI/model/API guards plus database immutability and ordered-prefix enforcement, scoped per chain | Verified live; validated clips reject edits and removal; a cut clip validates independently of the scene before it |
| RunPod worker | Custom H3 Extender image, endpoint `nqpfrj6twlaz5h` pinned to a digest, models resolved via `extra_model_paths`, MP4/MKV responses, `input.merge` and `input.fetch` job types | Rendering and `fetch` verified live for a single-clip chain; **merge never executed against a real multi-clip chain** |
| Application render pipeline | API workflow assembly (scoped per chain), authenticated RunPod submission, resumable polling, one-active-job project lock (recoverable via `comfyTR_abandon_render`), private video storage with signed previews, and volume-direct render recovery | Verified live for three clips across two chains |
| Wallet and payments | $5 minimum Korapay (NGN card) checkout, USD wallet ledger, render reservation, runtime settlement plus $0.30 margin, and automatic failure refunds. Creem removed. | Korapay migration not yet applied to the linked database; no sandbox keys configured; never exercised on a real charge |

## Scene cuts and final exports

Scene chains are implemented. The current Merge videos action joins stored chain
exports on the Next.js CPU and has passed the local 19.783-second fixture test.
The older RunPod input.merge implementation is a separate path and was not
exercised by that test. See the latest checkpoint and E2E report above.

## Workflow

1. Create a project from a typed idea, pasted scene or TXT/Markdown file. Select
   Draft, Standard or High quality and landscape, portrait or square frame size.
   Settings apply to every render and become fixed once clips exist.
2. Upload images to the account library and select project references. Use named
   `@mentions` such as `@Elena` in the story.
3. Choose **Create clip plan** for an empty project. The director returns readable
   descriptions, complete H3 prompts, image bindings and proposed end states.
   Linked images appear green; missing suggestions appear red. Upload an image,
   choose one from the library, or remove the suggestion. Linking updates matching
   draft clips and requires prompt recompilation before rendering.
4. In **Project → Clips**, use **Edit description → Update prompt**, submit a short
   change request, or choose **Compile/Recompile prompt**. Successful results save
   both prompt versions together; failed requests preserve pending edits for retry.
5. Next.js assembles an executable workflow and sends it with its reference images
   to RunPod after reserving generation credit. The worker returns video artifacts.
6. Preview the rendered clip and validate it. Earlier clips in the same continuous
   chain must be validated first; other chains are independent. The UI waits for
   the database save before showing a lock.
7. When every clip is validated, use **Merge videos** on the Clips tab. The server
   joins saved chain exports without another GPU render, then shows a preview and
   **Download merged video**. The private export is retained for subsequent visits.

Each project has a bookmarkable `/studio/projects/PROJECT_ID?tab=clips` URL.
Opening it fetches that project's saved details; sidebar entries load lightweight
summaries. Story and References tabs also have URLs, and old hash links migrate.
Account ownership is still required. Pending edits are saved before switching
project detail loads; late requests cannot replace the selected project.

For exact output dimensions, reference-resolution behaviour, source files, merge
limits and FFmpeg deployment setup, see the [frontend README](frontend/README.md#current-state).
The quality/reference migration
[20260912000004](supabase/migrations/20260912000004_comfyTR_project_quality_references.sql)
was applied to the linked database. Standard/High GPU rendering and production
merge packaging remain unverified. Existing projects retain Draft resolution.

Only image references are supported by ClipWeave. The current AI endpoint allows
12 clips, 9 selected project images, 50,000 story characters and a 500 KB request.
The account library can contain more than nine images. Each clip's ordered image
IDs determine its `<Picture N>` bindings. The broader vendored node supports modes
and media types that the customer frontend does not yet expose.

## Code layout and prompt editing

All application UI and AI request code is inside the Next.js **`frontend/`** folder.

| Location | Purpose |
| --- | --- |
| [frontend/src/components/studio.tsx](frontend/src/components/studio.tsx) | Screens, readable prompt editor, API calls and Supabase project persistence |
| [frontend/src/app/page.tsx](frontend/src/app/page.tsx) | ClipWeave launch page and early-access offer |
| [frontend/src/lib/server/director.ts](frontend/src/lib/server/director.ts) | Developer instructions, model settings and skill attachment |
| [frontend/src/app/api/director/route.ts](frontend/src/app/api/director/route.ts) | `POST /api/director`, auth, request checks and error handling |
| [frontend/src/lib/director-contract.ts](frontend/src/lib/director-contract.ts) | Input/output contracts, H3 section order and reference checks |
| [frontend/src/lib/studio-model.ts](frontend/src/lib/studio-model.ts) | Clip guards, synchronized revisions, history and continuity flags |
| [frontend/skills/minimax-h3-extender-sequential-director/SKILL.md](frontend/skills/minimax-h3-extender-sequential-director/SKILL.md) | H3 Director rules; detailed guides are in its `references/` folder |
| [supabase/](supabase/README.md) | Shared database link, migrations, RLS and image storage |
| [node/](node/README.md) | Vendored Extender; local changes documented in [FORK_NOTES.md](node/FORK_NOTES.md) |

Generated prompts are project data in account-scoped Supabase records, not source
files. Downloaded draft JSON includes technical prompts,
reference bindings and revision history; it is not an executable ComfyUI workflow.

## Local setup

Use Node.js 22.18 or newer. From the repository root:

```powershell
cd frontend
npm install
```

Set these variables in ignored `frontend/.env` (placeholder values only):

```dotenv
NEXT_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLIC_KEY
CHATGPT_KEY=YOUR_OPENAI_API_KEY
RUNPOD_ENDPOINT_API_KEY=YOUR_RUNPOD_API_KEY
RUNPOD_ENDPOINT_ID=nqpfrj6twlaz5h
SUPABASE_SERVICE_ROLE_KEY=YOUR_SERVER_ONLY_SERVICE_ROLE_KEY
KORAPAY_PUBLIC_KEY_TEST=YOUR_KORAPAY_TEST_PUBLIC_KEY
KORAPAY_SECRET_KEY_TEST=YOUR_KORAPAY_TEST_SECRET_KEY
KORAPAY_PUBLIC_KEY_LIVE=YOUR_KORAPAY_LIVE_PUBLIC_KEY
KORAPAY_SECRET_KEY_LIVE=YOUR_KORAPAY_LIVE_SECRET_KEY
RUNPOD_GPU_RATE_CENTS_PER_HOUR=58
CLIPWEAVE_MARGIN_CENTS=30
```

The two `NEXT_PUBLIC_` values configure the browser's Supabase client. `CHATGPT_KEY`
and `RUNPOD_ENDPOINT_API_KEY` stay server-side. `RUNPOD_ENDPOINT_ID` is server configuration.
The existing checkout already has env configuration; preserve it. Never commit env
files or put service-role, OpenAI or RunPod credentials in browser variables.

```powershell
npm run skill:upload
npm run dev
```

Open [localhost:3000](http://localhost:3000). The skill upload saves
`OPENAI_DIRECTOR_SKILL_ID` and `OPENAI_DIRECTOR_SKILL_VERSION` in ignored
`.env.local`. It skips uploading when an ID is already configured. Restart the
server after changing env values. See the [frontend README](frontend/README.md)
for prompt-rule changes and replacement skill uploads.

## AI planning and prompt editing

The backend uses `gpt-5.6-luna`, medium verbosity, medium reasoning, standard mode,
automatic reasoning summaries, `store: true`, and the requested reasoning/source
includes. It reads `CHATGPT_KEY`, not `OPENAI_API_KEY`.

The uploaded H3 Director skill is pinned by ID/version and mounted through hosted
shell with networking disabled. The model is instructed to read its guides. The
current SDK expects the version as a string. Project data and reference images are
sent to OpenAI; response storage is enabled. Raw reasoning is not sent to the UI.

`plan` is limited to empty projects; `revise` targets one unvalidated clip. Output
checks cover required fields, H3 section order and image bindings. These checks do
not prove creative quality or compatibility with a running ComfyUI worker.

Same-origin requests are required. Development on loopback permits guest requests;
production requires verified Supabase bearer authentication. Request throttling and
overlap prevention are per server process, not distributed quotas or job locks.

The live plan-and-revision check passed on 2026-09-10. Run it again from `frontend/`
after changing the model, skill or request contract:

```powershell
npm run test:director:live
```

This makes real API requests to plan and revise a short scene. On success it saves
an ignored `.director-smoke.json` artifact. It is not part of `npm test`.

## Supabase and persistence

The existing `supabase/` folder links to shared `general_db`. Preserve unrelated
migrations. All application tables use the exact case-sensitive `comfyTR_` prefix.

| Resource | Current use |
| --- | --- |
| `comfyTR_projects` | Live account-owned project stories, settings and cover images |
| `comfyTR_reference_images` | Live account image metadata used by the frontend |
| `comfyTR_project_references` | Live project image selections and mention names |
| `comfyTR_clips` | Ordered clip state with validated-clip immutability |
| `comfyTR_clip_prompt_versions` | Immutable readable and technical prompt history |
| `comfyTR_waitlist` | Private emails exposed publicly only through a masked queue RPC |
| `comfyTR_custom_users` | Private app profiles synchronized automatically from Supabase Auth |
| `comfyTR_wallets` | Available and reserved USD cents for each account |
| `comfyTR_payment_transactions` | Idempotent top-up records; `provider` is `korapay` (current), `flutterwave` or `creem` (historical) |
| `comfyTR_wallet_ledger` | Immutable top-up, reserve, settlement and refund entries |
| `comfytr-reference-images` | Public image bucket; JPEG/PNG/WebP, 20 MiB maximum |

Images are public by URL as requested. Metadata and uploads are account-owned
through RLS. Image replacements require new IDs/paths; client overwrite and deletion
are disabled. See [supabase/README.md](supabase/README.md) for upload behavior,
migrations and rollback-only database checks.

## RunPod Serverless worker

Project cache isolation is implemented in the published worker. Each request carries
a stable namespace instead of allowing every project to share one cache directory.

The deployable worker lives in `workers/video-render/` and is also pushed to
[DDstar1/ComfyUI_MiniMax_H3_Extender](https://github.com/DDstar1/ComfyUI_MiniMax_H3_Extender).
GitHub Actions successfully built commit `e1c4c07` as `linux/amd64` and published:

```text
ghcr.io/ddstar1/comfyui_minimax_h3_extender:runpod-latest
```

The image installs the custom node into RunPod's official ComfyUI worker and the
H3 disk cache defaults to `/runpod-volume/comfytr-cache`. The wrapper around
RunPod's normal ComfyUI handler accepts `input.workflow` plus optional
`input.images` and returns final MP4/MKV files under `output.videos`. It also
accepts `input.merge` to join finished chains.

**Models are not under `/runpod-volume/models`.** The Pod setup installs ComfyUI
onto the volume itself, so the weights live at `runpod-slim/ComfyUI/models`. A
Pod mounts the volume at `/workspace` and finds them; Serverless mounts it at
`/runpod-volume` and does not. The image appends an `extra_model_paths` entry
pointing at the real location. Relocating the weights was not an option: the
volume is 100 GB with 69.26 GB used and the five H3 models are ~52 GB.

Each render request must include a stable `input.cache_namespace` derived server-side
from the authenticated user and project IDs. The worker hashes it into a separate
directory beneath the cache root and serializes jobs within a worker. This preserves
validated continuity for the same project without sharing cache files across projects.

A live Queue endpoint now exists:

| Setting | Last recorded configuration 2026-09-12 |
| --- | --- |
| Name / ID | `my_extender_endpoint` / `nqpfrj6twlaz5h` |
| Template | `uoq6ryaqu6` |
| Image | pinned digest `…@sha256:85acd4ab…`, **not** the mutable `runpod-latest` tag |
| Region / volume | `EU-RO-1` / `my_100gb_volume` (`0oaqjjkos5`) |
| Workers | minimum `0`, maximum `3`, idle timeout `300` seconds |
| Job timeout | `1800000` ms (30 minutes) |
| GPU pools | `AMPERE_16`, `AMPERE_24` |
| FlashBoot | Off |

**Why the digest pin matters.** While the endpoint tracked `runpod-latest`, the
fleet ran a mix of images: workers that had pulled the new image found the
models, workers still on the cached old image reported empty model lists. The
same unchanged job then succeeded or failed depending on which worker picked it
up. Pinning to a digest makes the fleet uniform. The trade-off is that CI builds
no longer deploy themselves — rolling out is now an explicit
`runpodctl template update uoq6ryaqu6 --image <ref>`.

Measured on this endpoint: clip 1 took 4 m 51 s and clip 2 took 5 m 23 s of GPU
runtime at the 0.2 MP draft canvas, both at 608×352 with audio. Clip 2 produced
nearly double the footage for a similar runtime because validated clip 1 was
reused from cache rather than re-sampled.

### Measured Pod benchmark

Manual generation on an RTX 2000 Ada 16 GB Pod billed at $0.26/hour produced:

| Resolution selector | Six-second render | Approximate compute per clip | Thirty-clip projection |
| --- | ---: | ---: | ---: |
| 0.2 MP | 8m 48s and 9m 7s; 8m 58s average | $0.039 | 4h 29m / $1.17 |
| 0.4 MP | 17m 6s | $0.074 | 8h 33m / $2.22 |

The 0.4 MP test almost doubled runtime. At the lower setting the GPU reached 100%
VRAM while utilization was around 20%, so larger canvases can increase offloading
or fail on 16 GB. Resolution Selector outputs are connected to the Extender width
and height inputs. Changing resolution invalidates cached sequence geometry: use
one resolution for the whole sequence and regenerate from Clip 1. See
[the deployment guide](workers/video-render/VAST_SERVERLESS.md).

## Remaining backend work

- Verify the implemented CPU merge on the deployed host, including FFmpeg
  packaging, execution limits, and larger exports. Local merge is verified.
- Close the one remaining render-recovery gap: nothing catches a render that
  nobody ever polled at all, since neither the browser resume nor the
  server's direct-volume read triggers without someone opening the project.
  Needs a webhook or a server-side cron, both of which need service-role
  access this deployment doesn't have configured yet.
- Add the server-only Supabase and Creem secrets to Vercel, configure the Creem
  webhook, and complete one live $5 top-up. Wallet settlement has never run on a
  real charge — every settlement so far has been either owner-exempt or the
  zero-runtime recovery floor.
- Finish cancellation and operational retry controls.
- Decide how a project that has ever rendered can be deleted or archived.
  `comfyTR_wallet_ledger` holds a non-cascading reference to render jobs, so
  the client can delete a never-rendered project but not one with render
  history — confirmed live when the original fixture project could not be
  removed. Needs a soft-delete/archive design, not a schema change to weaken
  the audit trail.
- Add distributed quotas, idempotency and immutable render inputs. Director
  throttling is still per server process, not distributed.
- Decide cache retention. The volume is 100 GB with ~69 GB of models and no
  cleanup job, and both merge and render recovery read chain caches from it.
- Rollout is now an explicit step (`runpodctl template update uoq6ryaqu6
  --image <ref>`) since the endpoint is pinned to a digest rather than the
  mutable tag; decide whether to keep it that way or accept CI auto-deploying
  again.

The intended RunPod design is one clip per queued job and one job per worker.
Cache isolation is implemented in the worker and verified per chain: a
continuing clip reuses its own chain's validated prefix across separate jobs
on different workers, and a cut clip renders with none of an earlier chain's
context. Next.js derives the namespace server-side from the authenticated
user, project and chain. See [node/FORK_NOTES.md](node/FORK_NOTES.md).

## Checks and further documentation

Run from `frontend/`:

```powershell
npm run lint
npm test
npm run build
```

- [Frontend setup, prompt files and skill lifecycle](frontend/README.md)
- [UI plan](frontend/UI_PLAN.md)
- [Database and storage](supabase/README.md)
- [Vendored Extender documentation](node/README.md)
- [Vast Serverless image and API contract](workers/video-render/VAST_SERVERLESS.md)

## Reproducing the end-to-end test

See the [Claude Code end-to-end runbook](frontend/docs/e2e/README.md) for exact setup,
fixture, reference paths, browser steps, acceptance checks and debugging entry points.
Latest checkpoint: local Google sign-in and project loading passed. The connected
local prompt-revision retry still returned invalid model output after the schema
change; parser diagnostics are the next step. No render for this project has yet
been submitted. Preserve the existing four-by-five-second project (20 seconds).

## Startup watchdog — 2026-10-09

The service-only `comfyTR_vast_startup_watchdog` table stores shared per-pool
leases, completed-layer observations, replacement intent, and temporary machine
exclusions. Migration `20261009124026_comfyTR_vast_startup_watchdog.sql` has
been applied to the hosted database and is included in the workspace snapshot.
Five minutes without progress flags a stall; fifteen minutes permits replacing
a loading worker, with two replacement attempts and a one-hour host cooldown.
Running workers are protected. The app fix is deployed directly to Vercel.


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

### Startup progress accuracy (2026-10-11)

Startup progress retains the last known phase for the same worker when provider logs are temporarily unavailable. Stale observations show “checking progress” and hide the percentage; an existing worker without readable startup events shows preparation rather than GPU search. Model downloads run concurrently: “model file N/M” identifies a file, not the number of completed downloads. Percentages are labelled “This model” or “This layer”; rendering retains its completion metric. The application-only change requires no worker image rebuild.

### Frontend image budget (2026-10-11)

Maintained image assets must be at most 300,000 bytes. Removed unused starter icons, obsolete reference artwork, unused landing photos, and duplicate PNG story references. Status generation uses compressed WebP backgrounds and caps generated JPEG downloads at 300 KB. Keep the email logo, app icon, documentation screenshots, seed references, and status source backgrounds: they have uses beyond direct page imports.

### Render reliability follow-up (2026-10-11)

The startup display fix was pushed as frontend commit 87ba09a and Vercel reported a successful deployment. Missing provider logs retain the same worker's known phase with a checking-progress indicator and no stale percentage. This is a display correction, not a fix for workers stopping during rendering.

The later render 76ee8beb-0055-4e59-ac7d-175291a215d8 reached sampling step 20/22. Its last heartbeat was 07:38:55 UTC and last progress 07:39:09 UTC. Stop observations began at 07:45:02 UTC; the application failed and refunded the job at 07:50:03 UTC after provider stop confirmation. The preceding render completed successfully. A subsequent provider lookup returned no instance, and the log service reported no such container for instance 55351923. The shutdown cause remains unresolved; do not describe the startup display fix or heartbeat protection as resolving this failure. Future diagnosis requires worker/daemon logs retained before the instance disappears.
