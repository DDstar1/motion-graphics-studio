## Narration and caption refinements (2026-11-01)

Narration engine and voice share equal-width Story fields. Voice options show names only, motion continuity follows frame shape, and notifications use a distinct dark style. Story offers whole-project clip-plan and narration recreation; per-clip narration preparation has been removed.

Canonical platform voices converted through ElevenLabs are shared narration choices across accounts and excluded from personal saved voices. Sharing uses protected conversion receipts matched to the canonical platform description and an existing provider voice; private clones and recordings remain private. Native “Generated narrator” provides no fixed audio identity, so separate MiniMax clips may sound different even when both inherit it. Select a named reference or ElevenLabs voice in Story for consistency.

New subtitle presets group complete sentences for portrait and landscape, with small bold outlined captions that wrap naturally. This supersedes earlier one-word/four-word preset notes below. Existing saved captions and rendered videos are not automatically regenerated.

# Current ClipWeave status — 2026-11-01

This is the current handoff for the changes discussed through 1 November 2026.
It takes precedence over older dated README snapshots. Implemented behavior,
operational observations and proposals are distinguished below. Availability,
prices and account balances must be checked again before any future rental.

## Owner test generation is paused

The owner authorized implementation of the agreed public narration workflow,
while keeping agent-triggered test/project generation paused. Do not start audio,
images, videos, GPU rentals or paid voice previews as a deployment check. Do not
resume the unfinished Callum project without a new instruction to generate.
Signed-in product users may explicitly request the implemented narration flow;
ordinary video launch/wallet rules continue to apply.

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

## Latest editing changes — 2026-11-01

Edit prompt defaults to Quick edit, alongside Full prompt for direct scene-brief
changes. Drafts survive tab switches. Submitting closes the modal, animates the
clip card to 70svh and scrolls its centred progress into view. The server job
continues when navigating away. Clip options always show. The quick-edit field
has a subtle border, light background and the shared 0.6 placeholder opacity.

Sound cards and timeline segments share stable identity colours and retain their
numbered badges and names. Narration has no Remove control in Edit video → Sounds;
other sounds remain removable. No schema or sound placement format changed.

Quoted narrator lines introduced with timing directions are recognized as
assigned speech, fixing false Director revision rejection in the reported case.
Exact-word and unassigned-speech checks remain enabled.

## Implemented studio and editing behavior

- Input and textarea placeholders use muted text, opacity 0.6 and normal font
  weight. Project creation and Story controls use quieter borders and contrast.
- The project-type selector stays visible while scrolling the creation dialog.
  Visual-style and frame-shape previews sit beside their dropdowns; a style
  thumbnail opens a larger preview.
- Reference display names accept spaces. Saving creates the sanitized mention
  handle; suggested references prefill their category. Categories remain
  Character, Location and Object, with voice references limited to characters.
- Missing/unlinked reference mentions block readiness instead of displaying a
  misleading ready badge. Prompt revision controls and full-story blockers
  identify the clip that needs attention. Narration validation distinguishes
  spoken text from captions and visual instructions; conflicting speech needs
  review rather than silently inventing narration.
- Project cards replace Draft/Finished with a spinner and Generating while
  generation work is active.
- Edit video has a shared Playback speed control for both Trim and Sounds:
  0.25x, 0.5x, 0.75x and normal speed. Marks use original-video time; playback
  speed does not change the exported video's speed.
- Saved edits retain the original video. Separate sound tracks have timing,
  source offsets, gain and fades. Merges use the saved edited outputs.

## Implemented ElevenLabs integration

The owner explicitly approved project narration for all signed-in users through
the shared subscription. The public catalogue includes built-in voices and any
IDs explicitly curated in `ELEVENLABS_PUBLIC_VOICE_IDS`; private recordings and
unapproved designed/cloned voices are excluded. Voice Design/cloning, private
voice management and music generation remain owner-only. `ELEVENLABS_API_KEY`
stays server-side; credentials and subscription balances never enter public UI.

- Narration defaults to `eleven_v4`, with `eleven_v4_turbo` as the explicit
  alternative. Stability and Similarity are supported. Unsupported SSML, Style
  and Speed parameters are not sent.
- Director preparation can insert restrained emotional delivery cues while
  preserving the exact approved spoken words. Preparing cues does not purchase
  ElevenLabs audio. Delivery preparation is cached against the script, context
  and pinned skill version.
- Optional project narration is saved once as a private audio asset. The
  automatic workflow now requests provider timestamps, validates every word,
  partitions the approved recording at natural boundaries and plans one shot
  around each section. Source offsets/durations are attached to clip settings
  automatically; manual sound placement remains available in Edit video.
- Instrumental music is generated separately for 3–120 seconds and saved in
  the private sound library for reuse. Narration is bounded to 5,000 characters.
- Voice Design presents candidates for review and saves the selected provider
  ID. Consented Instant Voice Cloning accepts bounded recordings. Platform
  voice versions use the stored platform description and reuse a saved mapping;
  a description produces a similar designed voice, not an exact acoustic copy.
- Voice creation is a separate paid operation and can consume a voice slot.
  It must not run silently for every narration/project. Saved provider IDs,
  mappings, audio and delivery preparation are reused.
- A narration placement mutes the clip's entire original soundtrack in both
  preview and export, including native ambience and music. Music added as a
  separate sound placement remains independent. Speech-only separation is not
  implemented.
- Public narration spending is owner-authorized for signed-in users and requires
  explicit generation consent; private paid tools retain owner-only checks.
  Durable operation identities avoid duplicate purchases. Unknown paid outcomes
  remain reserved and are not automatically replayed. Confirmed provider
  rejections can be retried after correction.

The published `elevenlabs-audio` skill is immutable API version 2 (local 1.1.0), sourced from
`skills/elevenlabs-audio`. Its receipt contains downloaded-bundle hash evidence.
The application mounts the pinned skill only for relevant delivery preparation
through an OpenAI hosted shell with networking disabled and no provider key.
Playback, status, catalogue reads and reuse do not start a skill container.
The same skill ID was updated and the downloaded version-2 bundle hash-verified;
the application pin now points to that immutable version.

## Suggestion deletion durability — 2026-10-31

The Callum project had no Director jobs when a removed suggestion was written
back about four seconds after its render was queued. An older project snapshot
could overwrite the suggestion list; full-story startup also bypassed the shared
save queue and reloaded clips before flushing local edits.

Removal now awaits an immediate queued save before reporting success. Full-story
selection flushes that same queue before its database reload and submission.
Autosaves compare suggestion lists with the last acknowledged project snapshot
and omit unchanged lists; a stale status update cannot restore removed cards.
Realtime updates preserve locally pending suggestion changes. Compilation/revision
conflicts and zero-row updates fail visibly instead of acknowledging a deletion.
The owner's already-requested removal was restored with an owner-scoped,
updated-at/revision-checked write; both clips then had zero saved suggestions and
the same queued render was left untouched. No migration or new render is required.
Verification: 27 focused regressions and the production build passed. Mobile and
desktop fixtures hold an older autosave, remove a suggestion, immediately start
full-story generation, and reload; submission waits for saves and cards stay gone.

## Reference suggestion layout

Suggested reference-image cards now form a horizontal scroll-snapping strip.
On mobile, the next card peeks into view to indicate swiping. The strip is keyboard
focusable and retains upload, choose-from-library and remove actions per card.
Single suggestions use the full available width without a needless slider.
The section is labelled **Suggested references** and each card has a top-right
trash-button overlay, with space reserved so the title does not overlap it.

## Narration preview correction

A reported repeated “Sometimes” was a playback boundary bug, not a repeated word
in the saved Callum recording. The first section ends at 5.44 seconds. Browser
`timeupdate` events could be delayed; a controlled one-second main-thread stall
reproduced a stop at 6.20 seconds, after the next opening word was audible. Plain
text matching and a normal desktop playback check did not cover this case.

Clip previews now use cached, physically trimmed AAC sections, signed privately
for playback from zero. They stop at the file boundary without a JavaScript stop
timer. Original sound bytes, exact spoken words and full-track render offsets are
preserved. No paid TTS or GPU regeneration is required. The player also pauses its
actual mounted element on source changes/unmount. Derived previews are owner/sound
scoped, reused on later reads and included in sound deletion cleanup. Real FFmpeg
fixtures verify adjacent sections cannot include each other's audio.
This correction passed 69 focused regressions, the production build, TypeScript
and changed server/player lint. Mobile/desktop browser fixtures cover a deliberate
main-thread stall, horizontal scrolling, retained card controls and trash overlay
placement. No new ElevenLabs narration or GPU render was purchased.

## Implemented narration workflow

Both engines use the existing single prompt/scene-brief editor. A mixed prompt
is separated into exact narration and visual directions before planning. Plain
narration is valid input; the Director develops suitable visuals when none were
provided. Missing speech gets an explicit no-off-screen-narration message, and
ambiguous input asks the creator to identify the words. Captions/camera notes
are not silently spoken. Exact extracted words and their order are checked
again against the returned plan.

- **Standard:** Create clip plan prepares the usual prompts. Native narration
  is produced with the GPU video; there is no separate paid speech step.
- **ElevenLabs:** choose the engine and saved narrator, then Create clip plan +
  narration. An explicit confirmation shows a conservative credit ceiling.
  Generate a single recording first, validate word timing and create timed clip
  sections. Each card has Edit prompt, a compact narration player and Generate
  video. Extra settings/request controls are under More clip options.
- A visual-only prompt recompile preserves narration verbatim and reuses audio.
  Only explicit spoken-word or selected-voice changes flag replacement audio.
  The card progresses through Narration changed → Updating narration → Ready.
  Replacement is purchased only after consent, only for that clip; the previous
  recording remains available while it is being prepared.
- A missing/deleted asset is distinguished at the server from an unchanged saved
  section. Transient manifest/playback failures never authorize buying a new
  per-clip recording of unchanged shared narration.
- Narration must fit the shot. The automatic initial sections fit ten-second
  footage; changed narration can use the existing ten/fifteen-second clip
  durations, with prompt recompilation when duration changes. Overlong edits
  ask for a shorter line or another clip; saved replacement audio is retained.
- At delivery, the server validates owner/project/voice/text/source range and
  automatically trims and applies the recording through the background-sound
  system. The original video remains untouched. Tail-only delivery uses stream
  copy for the video and encodes the mixed audio, reducing CPU work. Existing
  creator video edits are preserved. Preview and merged exports use saved edits;
  merging waits for narration delivery rather than exporting a raw silent/mismatched
  source. Whole-original-soundtrack muting still applies.
- Completed-video status and completion callbacks can retry audio application
  using the saved media. This does not rent another GPU or regenerate speech.

## Shared ElevenLabs credit admission

A private R2 JSON ledger uses conditional writes/ETags to serialize reservations
across accounts and server instances, without a new database migration. Provider
usage, unresolved reservations and committed costs determine admission. A default
1,000-credit reserve is configurable via `ELEVENLABS_CREDIT_RESERVE`. Estimates
are conservative; the provider's `character-cost` header is used when present,
otherwise the ceiling remains accounted for. Billing resets do not erase
unconfirmed paid operations.

Low, inactive or unverifiable allowance disables new public narration purchases.
A confirmed billing/permission rejection also blocks new purchases globally for
five minutes before fresh checks. Public UI receives availability/catalogue only,
never the owner's balance. Server admission runs again before every new paid
operation. Owner-only legacy music/narration/Voice Design share the credit ledger.
Existing ready audio is reused before catalogue/credit admission and remains
playable/usable while new generation is unavailable. API mutations verify the
session, same origin, project ownership and explicit consent; old direct private
voice/music administration has not been made public.

## Deleted-instance storage budget correction

A deleted legacy retained worker (58293331) still reserved $16.53 per 31 days in
the budget ledger. Alongside three real volumes at $15.43, this left only $3.04
under the $35 cap and repeatedly rejected another $16.53 model-volume quote.
Vast's instance-detail response positively confirmed the old contract was gone.
A non-purchasing reconciliation under the shared lease removed that commitment;
real committed storage remained $15.43 and remaining budget became $19.57.
No volume or GPU was deleted, and the cap/RAM/verification filters were not relaxed.

The allocator now performs this confirmation automatically for bounded missing
instance entries, preserving costs on errors, rate limits or ambiguous replies.
It records confirmed releases durably. Genuine storage-budget waits surface a
safe progress label instead of silently repeating Looking for a GPU. Validation:
85 focused volume, allocator, ownership/inspection and startup-progress tests pass.
The existing queued job subsequently selected machine 153585, created local model
volume 58589982 within the cap and attached GPU instance 58589994. This is an
allocation observation, not a completed render or a current availability promise.

## Current GPU storage fallback policy

The owner now explicitly authorizes temporary GPU disk when persistent model
storage would exceed the $35/31-day cap. The cap governs buying new persistent
storage; it must not block otherwise eligible GPU capacity. Reuse a compatible
available volume first when ranking/filter requirements permit. When no volume
can be admitted, use a full temporary-disk GPU quote, never a cheaper 40 GB
volume-backed quote without its mount. Standard requires at least 120 GB disk,
Enhanced 160 GB, with higher configured disk requirements preserved.

The managed HTTPS worker path handles both storage modes. Temporary workers have
an explicit label, storage-mode health check and actual disk-size validation.
They use the normal model path without volume_info or the /data mount guard.
Existing persistent workers keep attachment checks and their current mounts.
Temporary contracts are deleted after idle; no stopped model disk is enrolled.
This means future temporary rentals download the models/runtime again.

Budget admission rebuilds current holdings from complete validated Vast volume
and instance API lists. Settled purchases retain a two-minute visibility receipt
then retire; unconfirmed provider mutations retain their reservations until
reconciled, to prevent double spend.
Historical audit/ranking data remains useful, but stale cost snapshots no longer
veto allocation. Inventory/quote errors cannot authorize a new persistent purchase;
temporary capacity can still be selected without purchasing a volume.
Verification priority, 96 GB system RAM minimum, GPU price caps, failed-host
exclusions and concurrency leases are unchanged. Verification includes 102 focused
allocator/policy tests, eight worker/auth tests, the production build and lint.
A read-only live check reported three current volumes at $29.76 per 31 days,
with zero pending purchases. No paid fallback trial was run.

## Earlier GPU rental and storage policy (fallback rules superseded above)

- H3 recruitment requires at least **96 GB system RAM** (`cpu_ram >= 96000`
  in existing Vast search units). Higher saved minimums remain higher. This
  applies to both general and retained-volume host quotes. The live Standard
  worker-group filter was also updated; changing it did not rent a GPU.
- Ranking v6 puts unresolved startup faults last, then explicit verification
  tier before retained-volume reuse, quoted model-storage cost, render proof
  and GPU price. A datacenter flag alone does not establish verified status.
  Verification is not a guarantee of sufficient memory or a successful render.
- Existing price, hardware, region, reliability and excluded-machine limits
  remain hard constraints. Do not relax the RAM minimum or price cap to reuse
  a cheap volume. If no eligible GPU exists, wait with an actionable error.
- Use separate local model volumes rather than retaining stopped GPU disks as
  the default cache strategy. A local volume is tied to its physical machine;
  it cannot attach to an unrelated host. The shared storage budget remains
  **$35 per 31 days**, across owned caches and pending reservations.
- Managed on-demand creation supplies atomic `volume_info` at `/data` under a
  durable profile lease. Startup requires the mount and links the fixed model
  directory to it before downloading. Actual provider attachment is checked.
  Vast can ignore requested `target_state: stopped`, so a guaranteed independent
  mount readback before any image download is not claimed.
- Native recruitment remains suspended for this path. Idle GPU deletion keeps
  separate model volumes and their useful runtime/model cache. A cached host
  must still have an eligible rentable GPU; owning storage does not reserve one.
- Retained-host quote failures defer allocation instead of silently purchasing
  another cache. Recruitment audits record checked/quoted retained machines.
  Offer selection reuses the inventory freshly read under the allocation lease
  to avoid a redundant account listing. Storage inventory GETs honor one short
  429 backoff; paid provider mutations are not automatically replayed.

## Implemented failure handling and its limits

An explicit Docker invalid-host-port rejection before container startup is
handled under the profile lease. After fresh ownership/identity checks and a
check that no render is assigned, the platform records the host failure and
deletes only the GPU contract. Its separate model volume remains. A later poll
selects another eligible machine and shows a launch-retry message. Three launch
failures in one hour stop recruitment and fail/refund the waiting render.
Recent failed-machine state also blocks re-rental if historical ranking data is
unavailable. Assigned renders are protected from this pre-start cleanup.

An assigned render with neither heartbeat nor progress for ten minutes now
fails independently of its stage deadline. Previously the 25-minute loading
allowance hid heartbeat loss while the provider container still said running.
Fresh heartbeats/progress protect slow live work. Failure/refund uses the atomic
unchanged-job check so a racing completion or newer heartbeat is preserved.
This liveness correction does not automatically retry an assigned render on a
new GPU or establish that every process death is an OOM event.

## Latest operational observation

The Callum project, A Blessing in Disguise, has saved narration, music and linked
reference images, but no finished video. Worker 58556722 on machine 148209
completed the seven model downloads, then its Python rendering process was
killed during loading. Memory exhaustion is suspected on that approximately
64 GB worker; host OOM evidence has not confirmed the cause.

The heartbeat correction was deployed and verified against this actual stale
job: it failed, released the reserved credit and replaced the loading state with
an error. The idle GPU contract was then deleted with no active renders present;
its model volume 58556695 was confirmed retained. The story run is stopped.

Retained volumes observed at cleanup: 58536010 on machine 153827; 58554516 on
154106 (the earlier Docker-port failure); and 58556695 on 148209. This is an
incident snapshot, not a current availability or pricing guarantee. Keep useful
caches within the budget and query the provider again before using/deleting any.

## Validation evidence

- Launch recovery, ranking, inventory, volume enrollment, startup progress and
  funding: 75 focused checks passed before the later RAM change.
- Liveness: four focused checks passed, including lost-heartbeat detection while
  loading and preservation of fresh heartbeat/progress evidence. The real stale
  job subsequently failed/refunded through the deployed code.
- RAM minimum: 19 focused recruitment, retained-volume and managed-worker checks
  passed; they cover upgrading 32 GB filters to 96 GB and preserving a higher
  128 GB requirement. TypeScript and changed-file lint passed.
- Public narration implementation: 88 targeted server/media regressions plus
  18 render workflow/status/submission/sampling regressions passed,
  including extraction, exact-word alignment, concurrent credits, low-credit
  gating, ready-audio reuse, uncertain outcomes and a real FFmpeg mux fixture.
  Additional checks cover ownership before extraction, exact cost settlement,
  quotation boundaries and no replacement charge on a transient manifest failure.
- Mobile (390px) and desktop (1440px) browser fixtures exercise planning, playback,
  shared-prompt editing, per-clip replacement and unavailable-engine gating while
  keeping saved playback available and offering a free retry for a failed storage
  check, with no horizontal overflow. Network writes
  and generation were mocked; no customer project was changed.
- A real temporary R2 object verified conditional create/update and rejection of
  stale ETags; it was deleted afterward. Metadata access confirmed built-in
  voices are available. The production build and TypeScript passed. The main
  Studio component retains three pre-existing effect lint errors; the new
  modules pass lint.
- The new skill version was uploaded to the existing OpenAI project/skill ID and
  its downloaded bundle hash-verified. No live narration or GPU render was
  purchased to verify this rollout. A successful future 96 GB render and paid
  end-to-end timestamped narration remain untested while generation is paused.
