# ClipWeave database and reference storage
Last updated: 2026-12-05

## Render reliability repair — 2026-10-10

Production rollout is complete: application commit `acf8e95` is Ready on www.clipweave.xyz; GitHub worker build 38091425781 succeeded for `vast-5548469`, digest `sha256:2cd2d3550ed8a389aba8785701ed410531aba1d5a7c9755b9745665a9ad00d12`. Standard group 48221 uses template `684bc8a1c67c5a5b41531dbd0c030344`; Enhanced group 50229 uses `2cc6dc883409ba558bf43c754ca9b3a2`. Caps remain $0.30/hour and $0.80/hour. Rollout found zero active renders and zero existing workers. See `docs/performance/vast-liveness-rollout-2026-10-10.json`. Frontend reliability/workflow tests, TypeScript and focused lint passed; Python ran 16 tests with two optional local dependency/media skips, and the published image build passed. Production rejects an invalid heartbeat token. The SQL race test was rolled back. Paid long-render validation remains outstanding.


The iPhone/Safari horizontal-chain fix is confirmed working by the owner and is retained unchanged. The historical failure investigation below remains useful evidence; the old GPU is now absent, so its state at the two failure timestamps cannot be reconstructed.

The application now uses individual-instance confirmation instead of treating absence from an account listing as a crash. Confirmed stopped state requires two minutes of confirmation and no recent progress/heartbeat. Authenticated worker health can identify the active job and veto a stop classification. Provider failures and missing records are ambiguous. A locked conditional failure RPC checks the latest progress update and heartbeat before using the existing exactly-once refund transaction. Failure evidence records the reason, instance, observation time, stop confirmation, last progress/heartbeat and stage. Terminal or freshly updated jobs cannot be failed by stale polls.

Workers report liveness every 30 seconds independently of real stage/step progress, with best-effort retry on subsequent iterations. Heartbeats never advance the progress bar. Quiet-stage limits are 15 minutes starting, 25 loading, 10 sampling, 20 finishing and 15 saving; a frozen stage can fail even with heartbeats. An assigned render has a 90-minute absolute deadline. Reasons distinguish confirmed worker stop, missing activity, frozen stage and absolute deadline. Waiting-for-capacity policy is unchanged. Direct capacity sessions last two hours and are closed after rendering; delivery tokens last two hours and upload URLs six hours. These changes preserve the user's 15-minute idle sleep/30-minute idle destruction policy.

Migration `20261010221811_comfyTR_render_liveness.sql` adds `heartbeat_at` and the restricted conditional failure RPC. It was applied to production and exercised inside a rolled-back transaction for stale progress, heartbeat races and repeated settlement; no user data changes from that test remain. Worker heartbeats and the longer capacity session require the new image; the application alone cannot change existing containers. A paid render beyond 30 minutes has not been run as validation.

## Render-profile migration — 2026-10-08

Migration 20261008111517_comfyTR_render_profiles.sql is applied to the linked
database. It adds a non-null render_profile column, defaulting to standard, to
both comfyTR_clips and comfyTR_render_jobs. Existing clips therefore retain
the current INT8 behavior until their chain's first clip is deliberately set
to Enhanced. The authenticated owner update grant covers the clip setting;
render-job profile values remain server-controlled.


> Workspace layout and setup: [Project structure and second-system setup](../../project-structure/README.md).

## Request-volume checkpoint — 2026-09-28

No database migration was required for the request-volume reduction. Server
routes now verify bearer tokens through `auth.getClaims()` in the frontend's
`render-auth.ts` helper, while retaining the bearer token on the Supabase client
so database RLS still applies. On asymmetric JWT signing this avoids a
`/auth/v1/user` call for each authenticated application API request; Supabase's
JWKS lookup is cached by the SDK. Do not change this helper to trust decoded
JWT contents without verification. Symmetric JWT signing makes `getClaims()`
perform a validation request, so the reduction depends on asymmetric signing.

## Latest documentation checkpoint — 2026-09-16

This mirrored database handoff remains current: the quality/reference and owner
analytics migrations are applied, private generated-video exports remain in
Supabase storage, and trusted usage writes accept `SUPABASE_SERVICE_KEY` or the
standard compatible `SUPABASE_SERVICE_ROLE_KEY`. The Duration/Render Studio
layout and validated-clip footer buttons were corrected the same day (the
desktop stacking previously described here did not actually apply; see the
root README) — presentation-only, requires no database change. Three further
fixes landed later the same day (disabled-button explanations, a regenerate
spinner, and live @mention highlighting in the description textarea) — all
client-side only, no migration, no new table, no changed query. See the root
README for the full account. Unknown provider costs remain unknown; wallet
deposits are not revenue.

**Later the same day — Korapay payments migration written, not applied.**
Creem is removed from the application code (its routes and UI are deleted),
replaced by Korapay Standard Checkout. Migration
[20260916000001_comfyTR_korapay_payments.sql](../../../../supabase/migrations/20260916000001_comfyTR_korapay_payments.sql)
adds `korapay` to `comfyTR_payment_transactions`'s provider check constraint
(alongside the pre-existing `flutterwave` and the now-unused `creem`, kept in
the constraint rather than removed since dropping it would force revalidating
every historical row for no benefit), adds a nullable `provider_metadata`
jsonb column, adds `paid_currency`/`paid_amount` columns recording what the
customer was actually charged (e.g. `NGN`, `4128.50`) separately from the
wallet's own USD-cent `amount_cents` — the two can differ once a currency
conversion happens, so both sides of the conversion are kept rather than only
the post-conversion USD figure — and adds a `comfyTR_credit_payment(uuid,
text, jsonb)` overload that stores a provider's raw confirmation payload
before crediting. This is needed because Korapay reports NGN while the wallet
stores USD cents, so unlike the Creem webhook there is no matching currency to
check the amount against. **This migration has not been pushed**
(`supabase db push --linked` not run for it). The existing 2-argument
`comfyTR_credit_payment` used by the Creem webhook is untouched. Also raised,
not decided: moving the wallet's base currency from USD to NGN (a "1 NGN = 1
token" model) — would require changing `comfyTR_wallets`'s
`check (currency = 'USD')` constraint, not just this migration.

**Later still — both applied.**
[20260916000002_comfyTR_payment_mode.sql](migrations/20260916000002_comfyTR_payment_mode.sql)
adds `comfyTR_payment_settings` (a singleton row, service-role only, no
authenticated/anon grant) holding `korapay_mode` (`test`/`live`), switchable
from `/admin`, plus a `payment_mode` column on `comfyTR_payment_transactions`
so the webhook verifies each transaction against the secret for the mode it
was actually checked out under, not whatever the admin toggle currently says.
**Both `20260916000001` and `20260916000002` are now applied** to this linked
database — confirmed via `supabase migration list --linked` showing both
present remotely, pushed with `supabase db push --linked` in this session
(dry-run first, one migration applied).


## Current database state — 2026-09-13

This handoff copy mirrors the active Supabase documentation. Both the
project-quality/reference migration and the owner analytics migration are applied.
`comfyTR_generation_usage` stores non-sensitive provider usage metadata through
server-only credentials; the `comfyTR_admin_records` RPC independently verifies
the designated owner before any cross-tenant read. Estimates with missing rates
or runtimes remain unknown, and wallet deposits are not booked as render revenue.

See [../../ADMIN_ANALYTICS.md](../../ADMIN_ANALYTICS.md) for the complete
configuration and accounting limits.


This folder is linked to the existing shared `general_db` Supabase project.

**Applied showcase migrations — 2026-09-28.**
`20260928000001_comfyTR_showcase_examples.sql` adds the private,
server-managed `example_template_key` used to seed one idempotent account-owned
copy of a published example. `20260928000002_comfyTR_published_examples.sql`
adds `is_example` and `example_published_at`, removes the original two-slug
constraint so the owner can publish future projects, and marks the initial
Last Train in Kyoto and The Light Still On source projects as published. Both
migrations are applied to the linked shared database.

The source project is the only publishable template. Account copies preserve
their own project, clip and editable reference rows; their clip video pointers
may safely reuse the source’s immutable private R2 media. Existing copies are
never overwritten on a later publish. Do not delete a published source until a
future retention/migration flow protects its shared R2 files.
Earlier migrations belong to other applications; do not rename or reset them.
All tables added for this application must use the exact `comfyTR_` prefix.
PostgreSQL identifiers must be quoted, e.g. `public."comfyTR_reference_images"`.
Supabase client table names are case-sensitive: `.from('comfyTR_reference_images')`.

## Reference library foundation

Latest application storage additions (2026-09-12): project quality and suggested
references are persisted by the project-quality/references migration. Final
merged videos use the existing private `comfytr-generated-videos` bucket under
`USER_ID/PROJECT_ID/exports/SOURCE_HASH.mp4`; no new export table is required.
The merge API verifies project ownership and source paths and returns one-hour
signed URLs. Public reference-image access is unchanged. Validation now waits
for its project save to succeed before the UI reports a locked clip.

- `comfyTR_projects`: account-owned project identities and titles.
- `comfyTR_reference_images`: reusable account image records. Each record points
  to immutable image bytes; replacements get a new ID and storage path.
- `comfyTR_project_references`: project image selections and readable mention
  names. Composite foreign keys prevent linking another account's references.
- `comfyTR_custom_users`: private application profiles for email/password and
  Google users, synchronized automatically from `auth.users`.

Image files are publicly readable in `comfytr-reference-images`. Database records
and storage listings remain account-owned through RLS. Authenticated users can
upload into their own UID folder. Upload limit: 20 MiB; JPEG, PNG, and WebP.
Client overwrite and deletion are disabled to preserve project references.
Archive library records with `archived_at`; trusted backend cleanup can later
remove unused files through the Storage API.

## Current frontend integration

### Project settings and suggestions

[20260912000004_comfyTR_project_quality_references.sql](migrations/20260912000004_comfyTR_project_quality_references.sql)
was applied to the linked database on 2026-09-12. It adds:

- `comfyTR_projects.quality`: `draft`, `standard`, or `high`, defaulting to `draft`.
- `comfyTR_clips.suggested_references`: a JSON array of `{name, description}`,
  defaulting to `[]`. These are suggestions, not foreign keys to existing images.
- Column-level authenticated update grants for both new fields.
- `comfyTR_guard_output_settings`: rejects ratio/quality changes once the project
  contains clips, including direct database updates through the client.

Actual uploaded images remain in `comfyTR_reference_images`; project membership
and ordered clip `reference_ids` remain separate. Resolving a suggestion updates
matching draft clips and marks their prompts stale. Removing it leaves subjects
described in words. Validated clips remain immutable.

### Scoped loading and exports

The sidebar reads project metadata only. Opening a project URL loads its project
row, clips, reference links, and prompt versions filtered to those clip IDs.
Queries include `owner_id`; RLS remains authoritative. Client autosave only sees
complete loaded/new projects, never sidebar summaries. Video preview URLs are
re-signed when project details load.

Merged exports are stored in the existing private video bucket at
`OWNER_ID/PROJECT_ID/exports/SHA256_OF_ORDERED_SOURCE_PATHS.mp4`. The merge API
checks ownership, every clip's validated state and each source path's owner/project
prefix. It reads the final cumulative video per chain and uploads an immutable
MP4, without changing clip rows or creating a render job. No new export table,
wallet transaction or migration is needed for merging. Existing owner storage
policies permit listing, reading and insertion. Signed preview/download URLs last
one hour; a later GET finds the stored export and issues new URLs. Different
source sequences get different hashes; retention/cleanup of old exports is not
implemented.

The Next.js application in `../frontend/` connects Supabase Auth, the public image
bucket and `comfyTR_reference_images`. Upload forms and library loading are
implemented. Seven real uploads and project/story/reference persistence after
reload were verified on 2026-09-11.

Project/story/clip drafts, project reference selections and AI prompt revisions
now synchronize to `comfyTR_projects`, `comfyTR_project_references`,
`comfyTR_clips` and `comfyTR_clip_prompt_versions`. `comfyTR_render_jobs` tracks
RunPod work and enforces one active render per project. `comfyTR_clip_video_assets`
keeps active and archived generated-video records. `comfyTR_waitlist` stores the
private launch registrations; public RPC output contains masked emails only.
From the October 5, 2026 launch until November 1, the server compares the signed-in
account's normalized profile email with this private table before applying the
waitlist render margin.
For normal addresses, the mask shows the first two and last two characters before
`@` and preserves the full domain, for example `da***ar@gmail.com`.
`comfyTR_wallets`, `comfyTR_payment_transactions` and `comfyTR_wallet_ledger`
store balances, verified Creem top-ups and the audit trail. Database functions reserve,
settle and refund render credit while holding row locks.

## Image upload contract

1. Generate a reference UUID and upload with `upsert: false` to
   `<auth-user-id>/<reference-id>/original.<extension>`.
2. Insert the image record with the same ID, `name`, and `storage_path`.
3. Save the storage path, not an expiring URL. Obtain the public URL with
   `storage.from('comfytr-reference-images').getPublicUrl(storage_path)`.
4. The frontend stores project image selections in `comfyTR_project_references`; deleting a
   project must leave the image in the account library.

Public images can be downloaded by anyone with their URL, including RunPod.
Do not expose a service-role key in the frontend.

The prepared RunPod worker accepts base64 reference images in its request. The render
route accepts the assembled workflow and image payload, submits the job, then copies
completed videos into the private `comfytr-generated-videos` bucket under the
authenticated account, project and clip path. The publish RPC archives a replaced
draft asset, attaches the new permanent URL to its clip and marks the clip ready in
one transaction. One-hour signed URLs provide authenticated previews. Archived objects remain stored for recovery; a later retention job
may delete them after a defined grace period.

The deployed worker requires `input.cache_namespace`. The future Next.js route must
derive it from the verified Supabase `auth.uid()` and an owned project ID. This
keeps the namespace authoritative and allows the worker to isolate persistent H3
cache directories without trusting identity values supplied by the browser.

Queue endpoint `nqpfrj6twlaz5h` now mounts the existing volume and can scale to three
workers. Before concurrent production use, the backend/database needs a project-level
job lock: only one worker may generate against a project's continuity cache at a
time, while unrelated projects may run concurrently.

The render-results migration adds account-owned jobs and video assets, the private
video bucket, a distributed active-project lock and transactional result publishing.

If storage upload succeeds but metadata insertion fails, the frontend reports the
partial failure. Orphan cleanup is not implemented. Archiving metadata does not
make an already-public image private.

## Migrations

Use the existing link from the repository root:

```powershell
supabase migration list --linked
supabase db push --linked --dry-run
supabase db push --linked
```

Inspect the dry run before pushing; only intended project migrations should be
pending. Do not run database reset against this shared database.

## Applied migration and verification

The applied application migrations are
[20260909000001_comfyTR_reference_library.sql](migrations/20260909000001_comfyTR_reference_library.sql)
and [20260910000001_comfyTR_projects_clips_waitlist.sql](migrations/20260910000001_comfyTR_projects_clips_waitlist.sql).
The follow-up [20260910000002_comfyTR_waitlist_email_mask.sql](migrations/20260910000002_comfyTR_waitlist_email_mask.sql)
keeps the full email domain visible while masking the middle of the local part.
The applied [20260910000003_comfyTR_custom_users.sql](migrations/20260910000003_comfyTR_custom_users.sql)
creates and backfills private user profiles and installs the Auth synchronization trigger.
The applied [20260910000004_comfyTR_render_results.sql](migrations/20260910000004_comfyTR_render_results.sql)
adds render jobs, generated-video assets and permanent video storage.
The applied [20260910000005_comfyTR_wallets.sql](migrations/20260910000005_comfyTR_wallets.sql)
adds prepaid wallets, payment records, the ledger and atomic render accounting.
The applied [20260911000001_comfyTR_creem_payments.sql](migrations/20260911000001_comfyTR_creem_payments.sql)
enables the Creem payment provider and updates top-up ledger descriptions.
Creem's application code has since been removed (see the checkpoint above),
but this migration is not reverted — the `creem` provider value and its
historical transaction rows remain valid.
The applied [20260916000001_comfyTR_korapay_payments.sql](migrations/20260916000001_comfyTR_korapay_payments.sql)
adds Korapay support the same way, plus `paid_currency`/`paid_amount` columns
recording what the customer was actually charged before any conversion. The
applied [20260916000002_comfyTR_payment_mode.sql](migrations/20260916000002_comfyTR_payment_mode.sql)
adds the owner-switchable test/live `comfyTR_payment_settings` row and a
per-transaction `payment_mode` column.
The applied [20260912000001_comfyTR_clip_chains.sql](migrations/20260912000001_comfyTR_clip_chains.sql)
adds `comfyTR_clips.continues_previous` (default `true`, so existing projects keep
behaving as one chain from clip 1), the flag that lets a clip cut to a new scene
instead of continuing the previous one.
The applied [20260912000002_comfyTR_abandon_render.sql](migrations/20260912000002_comfyTR_abandon_render.sql)
adds `comfyTR_abandon_render(job_uuid, reason)`, letting an owner release their own
render job that is stuck `submitting`/`queued`/`running` with no way for the client
to move it forward — `authenticated` only ever held `select, insert` on
`comfyTR_render_jobs`, and the existing `comfyTR_release_render` only releases the
wallet reservation, not job status, so a job whose result was never ingested
permanently blocked that project's one-active-render lock before this existed.
The applied [20260912000003_comfyTR_render_job_namespace.sql](migrations/20260912000003_comfyTR_render_job_namespace.sql)
adds `comfyTR_render_jobs.cache_namespace`, captured at submission time so a
later recovery read does not have to recompute a chain index that could have
drifted if clips were reordered or removed since.
They were applied using this folder's existing project link. Rollback-only checks in
[tests/comfyTR_reference_library.sql](tests/comfyTR_reference_library.sql) previously
passed for ownership isolation, immutable paths, archive behavior, project deletion
and bucket configuration. These are database checks, not a signed-in frontend
upload test. The 2026-09-10 migration was applied successfully after a CLI dry run.

See the [root README](../README.md) for project status and the
[frontend README](../frontend/README.md) for environment setup and prompt editing.

## 2026-09-12 checkpoint

Two clips of the Red Signal fixture rendered and were published through
`comfyTR_publish_render_result`: `comfyTR_clips.video_url` is set, the matching
`comfyTR_clip_video_assets` rows are `active` (1.7 MB and 3.2 MB), and both play
back through one-hour signed URLs. Clip 1 is `validated`.

**A persistence bug destroyed data before it was found.** Two faults combined:

- The reference sync deleted every `comfyTR_project_references` row for a project
  and re-inserted only when the in-memory selection was non-empty, so any save
  carrying an empty selection wiped the links and put nothing back. It now syncs
  by difference — delete only removed ids, insert only added ones.
- Client effects were keyed on the Supabase **user object**, which is recreated on
  every token refresh, so the project load re-ran and replaced local state with
  the database mid-edit. They now key on the stable user id, and the autosave only
  writes projects whose state actually changed.

The symptom was misleading: every director call failed with "A clip contains an
unavailable reference", which was the contract check working correctly on
corrupted state. If that error appears again, check
`comfyTR_project_references` before suspecting the model.

Worth knowing when debugging: clips carry their own `reference_ids`, independent
of `comfyTR_project_references`, so clips can survive intact while the project's
reference links are gone.

**Scene cuts and render recovery, same day.** A cut clip starts a new chain
(`continues_previous = false`) and gets its own `cache_namespace`
(`user:project:chainIndex`), which is captured on the render job row rather
than recomputed later. Validation and workflow assembly are scoped to a clip's
own chain — an earlier scene's clips no longer block or leak into a later one's
render. Three clips across two chains have rendered and played back.

A generation job's own `/status` result on RunPod is only queryable for
roughly 30 minutes after completion, confirmed live: a genuinely completed job
later 404'd. The video survives on the Network Volume regardless, and the
render route now reads it from there directly (a single-clip chain, over a
signed S3 request, no RunPod job) or asks the worker to join and return it (a
multi-clip chain, via its `input.fetch` job). Neither path touches this
database beyond the normal publish/settle calls once bytes are in hand.
Recovering a render that was never polled at all — nobody had the project open
before that window closed — still is not solved; see the root README.

## 2026-09-11 test checkpoint

The frontend now inserts new projects/clips and updates only mutable columns of
existing rows. This avoids sending protected identity columns in an upsert.
Production project/story persistence and seven uploaded reference selections
survived reload. A real four-clip, 20-second plan was generated. Prompt-history
roundtrip, generated-video storage and live validation remain to be verified.
The designated verified owner's billing exemption is server application logic;
no fake wallet balance, payment record or new migration was introduced for it.
Local development still connects to this shared database, so test writes are real.

## Reproducing the end-to-end test

See the [Claude Code end-to-end runbook](../frontend/docs/e2e/README.md) for exact setup,
fixture, reference paths, browser steps, acceptance checks and debugging entry points.
Latest checkpoint: the four-clip chain fixture is fully validated, retains seven
references after reload, and has a saved 19.783-second merged MP4. Preserve the
existing four-by-five-second project (20 seconds). Earlier dated checkpoints above
describe historical results, not the current state.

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

## Durable prompt jobs — 2026-10-09

The October 9 migrations add owner-readable Director job receipts, service-only
enqueue/claim/finish functions, a project edit lock, recoverable six-minute leases,
and shared processing concurrency. Completed prompt revisions are committed with
history atomically; stale client writes cannot replace a newer compiled revision.
The October 8 completed-clip edit migration permits owner brief changes while
preserving validation checks. These migrations are applied to the linked database.

`clipweave-director-recovery` calls `/api/cron/director-jobs` every minute through
pg_cron/pg_net. The route must be deployed with the frontend. If CRON_SECRET is
configured, supply the matching Authorization header in the cron request.
Rollback verification is in `tests/comfyTR_director_jobs.sql`.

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
