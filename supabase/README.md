# ClipWeave database and reference storage
Last updated: 2026-12-18

## Motion Graphics pipeline — 2026-12-18

Before deploying the Motion Graphics app flow, apply
`20261218145900_motion_graphics_project_kind.sql` followed by
`20261218153000_motion_graphics_pipeline.sql`. The first admits the new project
kind; the second adds owner-scoped narration/plan state and immutable render
versions. Browser roles can read only their own rows; server mutations use the
service role. Do not deploy the app feature until both migrations succeed.

## Suggested image updates — 2026-12-15

Apply [atomic suggestion update](migrations/20261215130000_atomic_suggested_reference_update.sql) before deploying the website. It adds service-role-only `comfyTR_update_suggested_reference(owner_uuid, project_uuid, suggestion_name, patch)`, which patches one suggestion in every clip of the project that has it, or removes it when `patch` is null.

## Old ElevenLabs sound clean-up — 2026-12-14

Apply [evict old generated sounds](migrations/20261214130000_evict_old_generated_sounds.sql) before deploying the website. It adds service-role-only `comfyTR_evict_generated_sounds(p_owner uuid, p_room integer default 1)`. Under the same advisory lock as `comfyTR_reserve_background_sound`, it deletes the oldest ready sounds whose file is `elevenlabs-narration-*` or `dialogue-*`, are over a day old, and are not referenced by `comfyTR_clips.narrator_voice->audio->soundId`, `comfyTR_clip_video_edits.background_sounds` or a dialogue job updated in the last two days. It returns the deleted rows' storage paths for file clean-up. Applied to production on 2026-12-14 with `supabase db query`, because the remote migration history differs from the local files.

## Merged video clip numbers — 2026-12-14

Apply [merge clip numbers](migrations/20261214090000_project_merge_clip_numbers.sql) before deploying the website. It adds `comfyTR_projects.merge_clip_numbers boolean not null default true`. Then apply [its update grant](migrations/20261215110000_grant_merge_clip_numbers.sql). Projects use column-level update grants, so every new column the page saves needs one.

## Video section offsets and queue estimates

Apply [description sections](migrations/20261213000003_describe_video_section.sql) and [enhancement sections](migrations/20261213161000_video_enhance_start_seconds.sql). Both video tables store the original source path, `start_seconds` and selected `duration`. Existing enhancement rows start at zero. The upload routes enforce the selection limits and verify the source before inserting a row.

The shared queue estimate uses render progress timestamps when `runtime_ms` is zero. The estimate and its measurement time travel in `worker_metadata`. No change to admission or rental accounting is required.

## Shared GPU admission and rental accounting

Apply [shared queue admission](migrations/20261213000001_shared_gpu_queue.sql) before [dedicated GPU rentals](migrations/20261213000002_gpu_rentals.sql). Deploy the website after both migrations succeed. The shared queue uses a transaction lock so concurrent dispatchers can admit only one clip. Rental RPCs reserve and settle prepaid wallet credit under a rental row lock. Only the service role may attach jobs to a rental or confirm a provider allocation.

A story in `paused_funds` keeps its selected clips and its next unfinished clip. The cleanup scheduler checks the balance and the last confirmed GPU rate before restarting it.

## Long story plans — 2026-12-09

Migration `20261209124101_align_story_planning_clip_limit.sql` raises the
publication limit to 60 clips. The existing finish RPC publishes the plan in
one transaction, checks the active lease and project snapshot, and verifies
reference ownership. The application validates dialogue and H3 prompt sections
before calling the RPC.

## Character dialogue delivery — 2026-12-09

The Director recovery cron processes `comfyTR_dialogue_jobs`. A job in
`converting_dialogue` with finalized turns can resume by mixing its ready
sound assets into `comfyTR_clip_video_edits`. The saved edit is guarded by
the original source path and current edit revision. Conversion and mix
workers share the existing lease and retry mechanism.

For a failed speaker lookup, check `speaker_mapping_request_failed` for the model, HTTP status and code. Before requeuing, verify the same owner, current clip source, saved transcript, expired lease and empty turns. Reset only the affected failed job to `mapping_characters` with zero attempts and no active lease. Keep the transcript. Never clear submitted turns to force another paid request.

Use the render job ID in `comfyTR_debug_logs` with source `server:dialogue`
to find `scripted_dialogue_timing`, `speaker_mapping_response`,
`dialogue_mix_finished`, or `dialogue_job_deferred`. The timing log records
the original speech window of each scripted line. Mapping logs contain speaker and character IDs
with confidence scores. Mix logs include the clip ID, outcome and track count.

## Shared debug log — 2026-12-07

Migration `20261207000001_comfytr_debug_logs.sql` creates `comfyTR_debug_logs`,
a publicly writable diagnostic log (owner decision): `anon` and `authenticated`
may INSERT `source`, `event`, `level`, `job_id` and `data` via a plain REST
POST with the publishable key; they cannot read, update or delete. Rows are
read with the service role. Size checks cap each row (`data` at 32 KB), and a
`pg_cron` job deletes rows older than 14 days. Example query:
`select created_at, source, event, level, data from "comfyTR_debug_logs" where job_id = '<id>' order by created_at;`

## Model-storage checker state — 2026-10-25

Migration `20261025184917_comfytr_vast_model_preparation_checker.sql` creates the
service-only `comfyTR_vast_model_preparation` singleton, initially enabled. It
stores the latest storage-source preflight result, ten-minute cadence and a
separate two-minute lease, so external cron does not acquire the active-render
recovery lock or financial allocation lease. RLS is enabled; public, anonymous
and authenticated roles have no grants. There is no new public RPC.

The enabled cron route currently waits for a connected, populated and validated
model source. It cannot allocate storage, start copies or rent GPUs. Safe
`model_preparation_check` events appear in existing owner-only process history;
the latest state survives audit-log failure. The $35 financial ledger is unchanged.
The owner-selected R2 provider/prefix pair lives in `state.source` and survives
checks and provider outages. Only safe source identity is preserved; keys and
arbitrary source metadata are discarded. The current gate is
`waiting_for_r2_transfer_support`. Follow-up test evidence is logged privately;
all temporary storage commitments were released after confirmed deletion.

## Persistent Vast model volume enrollment — 2026-10-25

Migration `20261025164523_comfytr_vast_volume_budget.sql` adds the service-only
global volume allowance row. Its $35 maximum covers both fidelities and operator
actions. A conditional lease and durable pre-request reservations prevent
concurrent over-allocation and duplicate creates after uncertain provider writes.
Known prices persist across incomplete provider observations; confirmed identities
reconcile reservations without double counting. The ledger is denied to browser
roles and protected by RLS. A live concurrent lease check admitted one winner.

Model volume enrollment and recruitment use the existing owner-only
`comfyTR_vast_worker_events` log for safe creation intents, allocated volume IDs,
machine identity and separate storage prices. Vast's owned-volume inventory
provides the volume-to-machine mapping. The ledger adds no public RPC. Real
unmet render demand can allocate within the shared allowance; cron/inspection
cannot. The operator setup command uses that same ledger rather than a separate
one-volume allowance or filesystem-only lock.

## Durable cold worker recovery state — 2026-10-24

Render wake recovery reuses the server-owned JSON state in
`comfyTR_vast_startup_watchdog`; no schema migration, new environment variable or
worker image is required. `state.demandReplacementBudget` has `scope: "demand"`
and a separate two-per-hour replacement allowance. The existing root maintenance
ledger retains its two-per-hour and two-per-UTC-day cap. Both ledgers remain under
the same lease and persist reservation receipts, cancellation/commit state and
ambiguous pre-DELETE decisions, so retries cannot charge twice or refund another
operation's allowance.
The same JSON state holds one-minute replacement/preflight retry markers.
Authenticated handoff saves the already selected worker in the existing
`comfyTR_render_jobs.worker_metadata.vast_worker` field, without changing the
signed provider grant or relying on another provider lookup for that identity.

Demand wake observations retain the first request time across rejected API calls.
At most three requests are spaced at least 60 seconds apart; replacement becomes
eligible after three minutes with repeated fresh stopped confirmation even if
none was accepted. Provider failures and unknown observations cannot authorize
deletion. Fresh job/instance checks protect assigned renders and live jobs with
unknown worker identity; failed-host exclusion and an individual confirmation
that the old contract is gone precede fresh recruitment. The existing 60-minute
queue and 90-minute allocated-startup deadlines are unchanged.

Operational history stays in the owner-only event log. DELETE acceptance is a
removal request; confirmed disappearance is a distinct event. Vast's generic,
derived Scheduling tooltip is not fresh occupancy proof or a newly added deletion
signal. The passive ten-minute external cron, its header configuration and the
absence of a continuous Next.js timer are unchanged. See the
[current policy and schedules](../frontend/README.md#cold-vast-standby-and-replacement--2026-10-24).

## Background sound library and edit settings — 2026-10-24

Applied migrations `20261024151835_comfytr_background_sound_library.sql` and
`20261024151843_comfytr_video_background_sound_edits.sql` add the private
`comfyTR_background_sounds` upload/library records and `background_sounds` JSON
placements on saved video edits. Owner SELECT is protected by RLS; all writes and
reservation/deletion/commit RPCs are service-only. Sound-only edits permit zero
cuts while requiring at least one actual cut or sound placement.

The account-scoped reservation lock enforces library/pending quotas. Edit commit
locks referenced ready, owned sound rows in UUID order; deletion locks the same
row and rejects saved references, preventing dangling editable placements during
concurrent save/delete requests. Source and prior edit revision checks remain.
`tests/comfyTR_background_sounds.sql` verifies ownership, sound-only save/reset,
stale source/revision handling, deletion conflicts and grants in a rolled-back
transaction. Audio bytes remain in private R2, not Postgres.

The subsequent tabbed editor and fixed-preview layout reuse this schema and
source/revision commit contract; they require no additional migration.

## Narration and reference slugs — 2026-10-23

The [full handoff](../docs/handoffs/2026-10-23-narration-references-vast.md) documents the unresolved live render separately from completed database changes. Applied migrations `20261021043255_comfytr_narration_workflow.sql` and `20261023103446_comfytr_reference_slugs.sql` add independent narrator settings and stable account-unique underscore reference slugs. All 101 existing references were backfilled; display-name edits retain handles. `tests/comfyTR_reference_slugs.sql` is a rollback-only authenticated regression check. Existing ownership/RLS and column-scoped UPDATE restrictions remain in force. No database schema change is needed for `worker_metadata.vast_handoff_diagnostic`.

## Render reliability repair — 2026-10-10

Production rollout is complete: application commit `acf8e95` is Ready on www.clipweave.xyz; GitHub worker build 38091425781 succeeded for `vast-5548469`, digest `sha256:2cd2d3550ed8a389aba8785701ed410531aba1d5a7c9755b9745665a9ad00d12`. Standard group 48221 uses template `684bc8a1c67c5a5b41531dbd0c030344`; Enhanced group 50229 uses `2cc6dc883409ba558bf43c754ca9b3a2`. Caps remain $0.30/hour and $0.80/hour. Rollout found zero active renders and zero existing workers. See `docs/performance/vast-liveness-rollout-2026-10-10.json`. Frontend reliability/workflow tests, TypeScript and focused lint passed; Python ran 16 tests with two optional local dependency/media skips, and the published image build passed. Production rejects an invalid heartbeat token. The SQL race test was rolled back. Paid long-render validation remains outstanding.


The iPhone/Safari horizontal-chain fix is confirmed working by the owner and is retained unchanged. The historical failure investigation below remains useful evidence; the old GPU is now absent, so its state at the two failure timestamps cannot be reconstructed.

The application now uses individual-instance confirmation instead of treating absence from an account listing as a crash. Confirmed stopped state requires two minutes of confirmation and no recent progress/heartbeat. Authenticated worker health can identify the active job and veto a stop classification. Provider failures and missing records are ambiguous. A locked conditional failure RPC checks the latest progress update and heartbeat before using the existing exactly-once refund transaction. Failure evidence records the reason, instance, observation time, stop confirmation, last progress/heartbeat and stage. Terminal or freshly updated jobs cannot be failed by stale polls.

Workers report liveness every 30 seconds independently of real stage/step progress, with best-effort retry on subsequent iterations. Heartbeats never advance the progress bar. Quiet-stage limits are 15 minutes starting, 25 loading, 10 sampling, 20 finishing and 15 saving; a frozen stage can fail even with heartbeats. An assigned render has a 90-minute absolute deadline. Reasons distinguish confirmed worker stop, missing activity, frozen stage and absolute deadline. Waiting-for-capacity policy is unchanged. Direct capacity sessions last two hours and are closed after rendering; delivery tokens last two hours and upload URLs six hours. These changes preserve the user's 15-minute idle sleep/30-minute idle destruction policy.

Migration `20261010221811_comfyTR_render_liveness.sql` adds `heartbeat_at` and the restricted conditional failure RPC. It was applied to production and exercised inside a rolled-back transaction for stale progress, heartbeat races and repeated settlement; no user data changes from that test remain. Worker heartbeats and the longer capacity session require the new image; the application alone cannot change existing containers. A paid render beyond 30 minutes has not been run as validation.


> Workspace layout and second-system setup: [Project structure and second-system setup](../frontend/docs/project-structure/README.md).

## Migrations added on 2026-09-30 (all applied to the linked database)

- `20260930000001_comfyTR_referrals.sql`: `comfyTR_custom_users.referral_code`
  (unique, assigned on insert and backfilled), `referred_by`, `referred_at`;
  `comfyTR_claim_referral(code)` (new accounts under 7 days old, once, never
  their own code) and `comfyTR_my_referrals()`.
- `20260930000002_comfyTR_account_waitlist.sql`: `comfyTR_join_waitlist_account()`
  joins with the signed-in account's email; execute on the email-only
  `comfyTR_join_waitlist` is revoked from browser roles.
- `20260930000003_comfyTR_referred_accounts.sql`: `comfyTR_my_referred_accounts()`
  returns first name, masked email and join date for the caller's referrals.
- `20260930000004_comfyTR_referral_mask.sql`: `comfyTR_mask_email_referral`
  shows three characters each side of the local part (one character when it is
  six or fewer).
- `20260930000005_comfyTR_waitlist_mask_three.sql`: `comfyTR_mask_email` (the
  public launch queue) uses the same three-each-side mask.

`auth.users` in this shared database has signup triggers for three apps
(`comfyTR_auth_user_profile_sync`, `on_auth_user_created` for
`trades_custom_users`, and `gadget_1_on_auth_user_created`), so every signup is
copied into each app's user table.

## Migrations added on 2026-09-26 and 2026-09-27 (applied to the linked database)

- `20260926000001_comfyTR_analytics_since.sql`: adds
  `comfyTR_payment_settings.analytics_since`. The owner's analytics count from
  this time; "Reset analytics" sets it to now and "Show full history" clears
  it. No records are deleted.
- `20260927000001_comfyTR_admin_render_worker_details.sql`: `comfyTR_admin_records`
  returns `worker_metadata` for renders again (20260925000001 had dropped it),
  so `/admin` shows waiting and cold-boot times, the GPU market when a render
  queued and the Vast machine that ran it.

`comfyTR_render_jobs.worker_metadata` for Vast renders now also holds
`vast_market`, `waiting_ms`, `cold_boot_ms`, `vast_assigned_at` and
`vast_worker`. New projects default `style` to "Match my references" in the
application (the column itself is unchanged).

## Migrations added on 2026-09-25 (all applied to the linked database)

Production renders moved to Vast.ai on this date. See the root README and
`frontend/docs/VAST_OPERATIONS.md` for the application side.

- `20260925000001_comfyTR_vast_render_callbacks.sql`: allows `vast` in
  `comfyTR_generation_usage.provider`; adds the service-role functions
  `comfyTR_complete_vast_render` (publishes the video, marks the clip
  validated, charges at most the reservation and refunds the rest) and
  `comfyTR_fail_vast_render` (marks the job failed and refunds it); lets
  `comfyTR_admin_records` return `runpod_job_id` so `/admin` can tell Vast
  renders apart. Vast jobs are recognised by a `runpod_job_id` beginning with
  `vast:` (`vast:waiting:<job>` and `vast:dispatching:<job>` while queued,
  `vast:<session>` once a worker has the job).
- `20260925000002_comfyTR_render_progress.sql`: adds
  `comfyTR_render_jobs.progress` (jsonb: stage, step, total and server
  timestamps), written only by the service role through
  `/api/renders/progress` and readable by the job's owner.
- `20260925000003_comfyTR_owner_render_reservations.sql`: adds service-role
  twins `comfyTR_reserve_render_for_owner(owner, job, amount)` and
  `comfyTR_release_render_for_owner(owner, job)` of the reserve and release
  functions, which read `auth.uid()`. The server uses them for every render so
  full-story clips can be submitted after the customer has closed the page.

Replaced (archived) rows in `comfyTR_clip_video_assets` are now deleted, with
their R2 files, as soon as a clip gets a new video; they are no longer kept for
recovery. `comfyTR_render_jobs.worker_metadata` also holds
`vast_rate_cents_per_hour`, the rendering host's hourly price used for the
charge.

## Latest documentation checkpoint — 2026-09-16

The linked database currently supports project-level quality/frame locking,
AI-suggested references, account-scoped project loading, render-job recovery,
private merged exports, prepaid wallets and owner-only analytics. The latest
Studio Duration/Render vertical layout is a frontend-only presentation change;
it does not alter the persisted duration, chain render-profile inheritance,
RLS policies or migrations.

The analytics migration is applied. `comfyTR_generation_usage` accepts only
trusted service-role writes, while `comfyTR_admin_records` verifies the
designated confirmed owner for cross-tenant reads. The application recognizes
the existing server-only `SUPABASE_SERVICE_KEY` and the standard compatible
`SUPABASE_SERVICE_ROLE_KEY`. Missing rate/runtime data stays unknown rather
than being recorded as free cost.


## Current database state — 2026-09-13

The linked database has the project-quality/reference migration and the owner
analytics migration applied. Preserve existing shared-project migrations; do not
rename, reset or replay them selectively.

- `20260912000004_comfyTR_project_quality_references.sql` stores project quality
  and clip-level suggested references, and prevents direct ratio/quality edits
  once clips exist.
- `20260913000001_comfyTR_admin_analytics.sql` adds
  `comfyTR_generation_usage` and the paginated
  `comfyTR_admin_records` RPC. The RPC independently requires the verified
  designated owner before cross-tenant reads. Customer roles cannot write usage
  telemetry or read other accounts' data.
- The application records OpenAI token metadata and RunPod runtime estimates when
  its server-only service key is configured. It stores no prompt body, reference
  image or media payload in this ledger. Unpriced or historical usage remains
  unknown rather than being counted as free.
- Wallet deposits are not render revenue. Current wallet liability is separate
  from the selected analytics period, and true net profit is intentionally not
  shown until all external costs are reconciled.

See [frontend/docs/ADMIN_ANALYTICS.md](../frontend/docs/ADMIN_ANALYTICS.md) for
configuration, accounting boundaries and verification notes.


This folder is linked to the existing shared `general_db` Supabase project.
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
# Owner analytics migration

`20260913000001_comfyTR_admin_analytics.sql` adds a service-role-only generation
usage ledger and a paginated `comfyTR_admin_records` RPC. The RPC independently
checks the verified operator in auth.users before reading cross-tenant data.
It does not expose prompts, media URLs or payment provider secrets. See
[admin setup](../frontend/docs/ADMIN_ANALYTICS.md). The migration was applied
to the linked database on 2026-09-13. Do not reset the shared database.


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

## Video host storage observations

Migration `20261213205100_vast_volume_observations.sql` adds the service-only table `comfyTR_vast_volume_observations`. Each UTC day and machine has one row with the latest check time, GPU name, available GB and USD per GB per 30 days. Null capacity and price indicate no matching local offer during that check. The admin analytics route pages through `comfyTR_latest_volume_quotes` to count each machine once per reporting period. These snapshots are independent of the storage reservation ledger.
