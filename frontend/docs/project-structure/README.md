> Repository layout updated 2026-10-11: this service is part of the single `DDstar1/Comfy__Video_Creator` repository. See the root README for the authoritative layout and build paths. Older separate-repository instructions below are historical.

# ClipWeave project structure and second-system setup
Last updated: 2026-12-05

## Render reliability repair — 2026-10-10

Production rollout is complete: application commit `acf8e95` is Ready on www.clipweave.xyz; GitHub worker build 38091425781 succeeded for `vast-5548469`, digest `sha256:2cd2d3550ed8a389aba8785701ed410531aba1d5a7c9755b9745665a9ad00d12`. Standard group 48221 uses template `684bc8a1c67c5a5b41531dbd0c030344`; Enhanced group 50229 uses `2cc6dc883409ba558bf43c754ca9b3a2`. Caps remain $0.30/hour and $0.80/hour. Rollout found zero active renders and zero existing workers. See `docs/performance/vast-liveness-rollout-2026-10-10.json`. Frontend reliability/workflow tests, TypeScript and focused lint passed; Python ran 16 tests with two optional local dependency/media skips, and the published image build passed. Production rejects an invalid heartbeat token. The SQL race test was rolled back. Paid long-render validation remains outstanding.


The iPhone/Safari horizontal-chain fix is confirmed working by the owner and is retained unchanged. The historical failure investigation below remains useful evidence; the old GPU is now absent, so its state at the two failure timestamps cannot be reconstructed.

The application now uses individual-instance confirmation instead of treating absence from an account listing as a crash. Confirmed stopped state requires two minutes of confirmation and no recent progress/heartbeat. Authenticated worker health can identify the active job and veto a stop classification. Provider failures and missing records are ambiguous. A locked conditional failure RPC checks the latest progress update and heartbeat before using the existing exactly-once refund transaction. Failure evidence records the reason, instance, observation time, stop confirmation, last progress/heartbeat and stage. Terminal or freshly updated jobs cannot be failed by stale polls.

Workers report liveness every 30 seconds independently of real stage/step progress, with best-effort retry on subsequent iterations. Heartbeats never advance the progress bar. Quiet-stage limits are 15 minutes starting, 25 loading, 10 sampling, 20 finishing and 15 saving; a frozen stage can fail even with heartbeats. An assigned render has a 90-minute absolute deadline. Reasons distinguish confirmed worker stop, missing activity, frozen stage and absolute deadline. Waiting-for-capacity policy is unchanged. Direct capacity sessions last two hours and are closed after rendering; delivery tokens last two hours and upload URLs six hours. These changes preserve the user's 15-minute idle sleep/30-minute idle destruction policy.

Migration `20261010221811_comfyTR_render_liveness.sql` adds `heartbeat_at` and the restricted conditional failure RPC. It was applied to production and exercised inside a rolled-back transaction for stale progress, heartbeat races and repeated settlement; no user data changes from that test remain. Worker heartbeats and the longer capacity session require the new image; the application alone cannot change existing containers. A paid render beyond 30 minutes has not been run as validation.


This guide shows exactly what belongs together when ClipWeave is moved to another computer. It distinguishes the application Git repository from the local infrastructure folders it depends on.

## Current source layout

```text
ClipWeave/                                      # your workspace folder
├── frontend/                                   # Git repository: DDstar1/Comfy__Video_Creator
│   ├── src/                                    # Next.js application and API routes
│   ├── public/                                 # browser-served static assets
│   ├── docs/                                   # application, operations, and test documentation
│   ├── e2e/                                    # Playwright end-to-end tests
│   ├── scripts/                                # maintenance and deployment helpers
│   ├── .env.local                              # local secrets — never commit
│   └── package.json
├── supabase/                                   # local Supabase CLI project and all database migrations
│   ├── migrations/
│   ├── tests/
│   ├── config.toml
│   └── README.md
├── workers/qwen-voice/                         # Vast Qwen voice worker source and Dockerfile
│   ├── handler.py
│   ├── Dockerfile
│   └── README.md
├── workers/video-render/                       # MiniMax H3 video worker: DDstar1/ComfyUI_MiniMax_H3_Extender
└── node/                                       # local MiniMax H3 ComfyUI custom-node source
```

`frontend/` is the only current GitHub repository required to run the web application:

```text
https://github.com/DDstar1/Comfy__Video_Creator.git
```

`workers/video-render/` is a separate historical Git repository:

```text
https://github.com/DDstar1/ComfyUI_MiniMax_H3_Extender.git
```

ClipWeave now uses **Vast** for both video rendering and Qwen voice creation. The legacy repository remains useful for rebuilding or examining the MiniMax H3 worker image, but it is not required for day-to-day web development or for the current rendering path.

The `supabase/`, `workers/qwen-voice/`, and `node/` folders are currently local workspace infrastructure, not Git repositories. Back them up securely alongside the application, or move them into a private infrastructure repository before relying on a second machine. They contain the database migration history and worker source that the web repository does not include.

## Set up a new system

1. Install Git, Node.js 20 or newer, npm, and the Supabase CLI.
2. Create a workspace directory and clone the application as `frontend`:

   ```bash
   mkdir ClipWeave
   cd ClipWeave
   git clone https://github.com/DDstar1/Comfy__Video_Creator.git frontend
   cd frontend
   npm ci
   ```

3. Restore the sibling `supabase/`, `workers/`, and `node/` folders from the secured infrastructure backup so they sit beside `frontend/`, exactly as in the tree above. If you need the legacy worker source, clone it as `workers/video-render/`:

   ```bash
   cd ..
   git clone https://github.com/DDstar1/ComfyUI_MiniMax_H3_Extender.git workers/video-render
   ```

4. Create `frontend/.env.local` from the secured deployment secret store. Do not copy or commit `.env`, `.env.local`, credentials, tokens, or `.pem` files through Git. At a minimum, the web app needs the Supabase URL and publishable key; server features also require the service key, `VASTAI_API_KEY`, R2 storage credentials, and the relevant OpenAI and payment-provider values. The complete variable names are defined by the server modules and deployment environment.
5. In the restored `supabase/` folder, link the intended Supabase project and apply the migration history only after confirming that the target is correct:

   ```bash
   cd ../supabase
   supabase link
   supabase db push
   ```

   The shared database uses `comfyTR_` tables. Never reset, rename, or selectively replay its existing migrations.
6. Configure the Vast endpoints. The video endpoint is `clipweave-minimax-h3`; the voice endpoint name defaults to `clipweave-qwen-voice` and can be set with `VAST_VOICE_ENDPOINT_NAME`. Put `VASTAI_API_KEY` only in the application’s secret environment. See [Vast operations](../VAST_OPERATIONS.md) before changing live capacity or worker filters.
7. Start the application:

   ```bash
   cd ../frontend
   npm run dev
   ```

   Then open `http://localhost:3000`. A useful pre-deployment check is `npx tsc --noEmit`.

## What each piece does

| Component | Purpose | Required for normal web development? |
| --- | --- | --- |
| `frontend/` | The ClipWeave Next.js web app, Studio, admin, APIs, and Vast routing. | Yes |
| `supabase/` | Database schema migrations, storage/RLS tests, and Supabase CLI configuration. | Yes when setting up or changing the database |
| `workers/qwen-voice/` | The Qwen voice-generation HTTP worker packaged for the Vast voice endpoint. | Yes when rebuilding or changing voice-worker deployment |
| `node/` | The local MiniMax H3 ComfyUI extension source used to build or repair the video worker. | Only for rebuilding/changing the video worker |
| `workers/video-render/` | MiniMax H3 video worker, custom nodes, and deployed image source. | Yes for the present Vast runtime |

## Private media storage

The application stores generated videos, reference images and voice audio in
one private Cloudflare R2 bucket. The top-level prefixes are `videos/`,
`references/` and `audio/`; `motion-context/` and `dispatch/` are worker-only
support data. The browser never receives bucket credentials. It asks the app
for a short-lived signed URL after ownership has been checked.

When moving to another system, configure the R2 endpoint, bucket name and
server-only access credentials in the deployment secret store. Keep the
Supabase database and Auth configuration too: they retain media metadata,
ownership and project links, even though new media bytes go to R2. Legacy
Supabase Storage media remains readable during the transition.
### Browser access and CORS

R2 is intentionally private. The Studio can display a reference with a
short-lived signed URL, but clip generation sends only its owned R2 path to
`POST /api/renders`. The server verifies ownership, downloads and encodes the
optimized original for the worker payload. This keeps the browser request below
Vercel’s request-body limit and means the R2 bucket does **not** need to grant
browser CORS access to the production domain. Do not change this to a public
bucket or add permissive CORS rules simply to make rendering work.

`npm run dev` starts Next.js in Webpack mode. This avoids a Turbopack HMR
subscription failure observed in this Windows workspace that could interrupt
browser requests while files were changing.
## Deployment order

1. Restore or clone the application repository.
2. Restore the sibling infrastructure folders.
3. Set secrets in the local environment and the hosted deployment; verify they are never tracked by Git.
4. Link Supabase and apply the migrations once to the intended database.
5. Verify the Vast video and voice endpoints exist and have their application secrets.
6. Run the app locally, then deploy `frontend/` to the hosting provider.
7. Restore or verify the Supabase Cron `clipweave-vast-cleanup` job described below. If setting `CRON_SECRET`, update the scheduler Authorization header and the GitHub backstop together.

## Operational references

- [Application overview](../../README.md)
- [Vast operations](../VAST_OPERATIONS.md)
- [API routes](../../src/app/api/README.md)
- [Server modules](../../src/lib/server/README.md)
- [End-to-end test notes](../e2e/README.md)
- [Supabase workspace documentation](../workspace/supabase/README.md)

## Before handing the project to another system

- Confirm that the database migration folder and both worker source folders have been included in the secure handoff.
- Transfer secrets through a password manager or cloud deployment secret store, never in source control.
- Confirm that the receiving machine points to the intended Supabase project and Vast account before running migrations or submitting generation work.
- Keep the application repository and the infrastructure backup versioned together; a web commit may depend on a later migration or worker contract.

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

## Brief and generation prompt agreement — 2026-10-10

The Director saves its readable brief and technical prompt as a pair. Plain recompiles preserve the title without restoring the obsolete brief over the compiled description. Spoken dialogue must appear verbatim in both versions and in the same order. Silent source briefs cannot import dialogue from neighbouring clips. Camera and timing detail may be richer in the technical prompt, while scene actions, speakers, references and audio must agree. Dialogue validation blocks inconsistent stored prompts before rendering and stops full-story readiness at the first mismatch. Such clips show a review warning and a recompile action. Semantic visual agreement remains a Director instruction rather than a complete automated proof.

The Cold Open Applause and One Job prompts were repaired in the saved project: clip 1 contains only applause and nonverbal reactions, with fading applause carried into clip 2; clip 2 contains Mia's reprimand followed by Kai's production-value reply exactly once. Both keep the room and character references. Repairs use the existing transactional Director completion path, preserving prompt history and marking later clips for continuity review. Existing video files are unchanged until regeneration. No worker image rebuild or database schema migration is required.
