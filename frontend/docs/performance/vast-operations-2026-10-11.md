# Vast video operations — 2026-10-11

## Current render and worker settings — 2026-10-11

- Standard and Enhanced application workflows use **20 sampling steps**. The server upgrades the previous 22-step setting from older open browser pages to 20 before validation; other invalid settings remain rejected.
- Progress percentages measure the current sampling steps, model file, or Docker layer. Starting, loading, decoding and saving remain indeterminate when no measurement is available. Sampling estimates exclude decoding and delivery; stale transfer percentages are hidden.
- Standard group `48221` allocates **80 GB** for new rentals and caps `dph_total` at **$0.45/hour**, with at least **32 GB system RAM**. Enhanced group `50229` retains **150 GB**, **$0.80/hour**, and **96 GB system RAM**. Existing hardware/reliability restrictions apply; storage and transfer charges may be additional.
- Idle sleep remains **15 minutes**. Application cleanup defaults to deletion after **60 total idle minutes**, subject to the deployed `VAST_COLD_WORKER_IDLE_MINUTES` override. An existing 100 GB rental is not resized by the 80 GB setting.
- Video completion retries temporary DNS/connection failures, timeouts, HTTP 408/429 and 5xx responses up to eight attempts with bounded backoff. It reuses the uploaded video and signed payload; permanent errors fail immediately. TLS verification remains enabled.
- Both video pools are pinned to `ghcr.io/ddstar1/comfyui_minimax_h3_extender:vast-362c6fd@sha256:04123c57072a048dda21c769b5f431365caad6d99cd6d61c4f81ccbe1ba12242`, built from merged main commit `362c6fd`. Standard template: `761395` / `07a3559465569bfe061d771007b6c02e`; Enhanced template: `761396` / `df62bfd6fe7d0e9e8d545842152873c4`.
- Updating a worker image replaces its container and restarts startup. The observed rollout required fresh model downloads; budget for this delay and confirm no assigned render is running before restarting a worker. Provider “running” state alone does not establish application readiness.

Application changes were pushed to main through `59af0c4`, and Vercel reported successful deployment. The published image's source revision and the Standard worker's new image were verified. This does not claim a completed render using the new image. Older incident and rollout sections below are historical.

## Recruitment policy

Standard worker group 48221 uses a $0.45/hour rental-price ceiling and a minimum of 32 GB system RAM (API filter `cpu_ram >= 32000`). These are provider group settings, not hard-coded application defaults. Other hardware, disk, bandwidth, reliability and transfer/storage-cost restrictions remain in effect. Enhanced retains its existing recruitment filters; both pools now use the rebuilt image documented above. Storage and network charges may be additional.

Commit `f2f4bcc` makes Standard recruitment compare verified and unverified offers together and select the lowest `dph_total` among matching offers. It removes the previous machine equality when checking the market while preserving failed-host exclusions. Existing starting/running workers are retained; the application does not interrupt an active render to move to a cheaper host. Enhanced retains its verified-first policy. Offer counts and prices are snapshots, not guarantees of availability.

## Active-render task tracking

Provider logs for worker 55351923 showed a task dropped at 07:24:25 UTC and an idle stop at 07:39:24 UTC, while application sampling progress continued until 07:39:09 UTC. This supports lost provider task tracking as the cause of the interruption.

Commit `60bc4fb` removes synthetic task metadata from authenticated direct routing. A real signed Vast router grant is required, the target host/port is checked, and the original request metadata is passed into the worker's capacity session. This application change needs a frontend build/deployment, not a worker image rebuild. It does not change the idle timeout. The correction passed focused regression checks and the production build; a successful live render is still required to verify the incident is resolved. A later retry failed during image startup before it could validate rendering.

## Image-download replacement policy

Commit `cc71346` extends the existing shared pool watchdog:

- New downloaded-byte high-water marks or newly completed layers reset the progress timer. Repeated logs and retry messages do not count as progress.
- Five minutes without observed progress is marked stalled; ten minutes permits replacement of a worker still in `loading` state.
- At least three matching registry connection/authentication failure lines, with two minutes without progress, permit earlier replacement. Polling the same snapshot does not accumulate failures. Fresh byte/layer progress resets the failure baseline.
- Unavailable logs are not evidence of stalled startup. The provider state is checked again before deletion; running workers are protected.
- Replacement excludes the failed machine for one hour and removes a conflicting machine equality so another host can be recruited. The existing budget permits two replacements, after which exhausted startup capacity is stopped and waiting jobs use the failure/refund path.

Watchdog checks are shared by jobs in the pool, normally no more than once per minute. Thresholds depend on readable provider logs and the retained log window; they are not an exact per-layer retry counter. This change passed ten focused startup/recruitment tests, lint and a production build including TypeScript. Vercel reported deployment success. No worker image rebuild was needed.

## Image size audit

Manifest/build-history inspection of digest `sha256:2cd2d3550ed8a389aba8785701ed410531aba1d5a7c9755b9745665a9ad00d12` found 39 layers totaling 14.74 GB compressed. Approximately 14.67 GB is inherited from `runpod/worker-comfyui:5.10.0-base`; ClipWeave additions total about 69 MB.

| Installation layer | Compressed size |
|---|---:|
| ComfyUI installation | 6.66 GB |
| Later PyTorch and dependency installation | 4.69 GB |
| CUDA libraries | 2.06 GB |
| cuDNN | 0.70 GB |

MiniMax model weights already download separately at startup through `vast_provision_models.py`. The main opportunity is rebuilding the base with one compatible PyTorch installation and without retained package caches. Build history suggests repeated package installations but does not establish exact duplicated filesystem contents or achievable savings. Removing files in a later layer does not remove earlier layer bytes. Preserve the inherited handler, Python environment and NVIDIA startup behavior, and validate GPU rendering before switching an image digest.

This audit did not rebuild or switch the worker image. The digest above identifies the inspected artifact, not a fresh verification of every pool's current image. Older README rollout sections are historical records; this document supersedes their Standard price and recruitment-policy statements.
