# Vast.ai operations runbook

How ClipWeave's production renderer is set up on Vast.ai and how to inspect or
change it. Last verified 2026-09-25. Recheck live settings before acting: offers
and instance states change constantly.

## What is deployed

| Item | Value |
| --- | --- |
| Endpoint | `clipweave-minimax-h3`, id `38350`; `max_workers=3`, `cold_workers=1`, `min_load=0`, `inactivity_timeout=600` (10-minute warm window, set 2026-09-28; was 1800) |
| Workergroup | `48221` |
| Template | id `755350`, image `ghcr.io/ddstar1/comfyui_minimax_h3_extender:vast-ae54968`, hash `42197542b6238751da0f8299572246d9`; onstart `bash /vast-start.sh`, 100 GB disk, Docker options `-p 3000:3000 -e WORKER_PORT=3000` |
| Worker search | `verified external=false rentable rented=false gpu_ram>=24 cpu_ram>=48 total_flops>=40 num_gpus=1 disk_space>=100 inet_down>200 cuda_max_good>=12.8 compute_cap>=800 reliability>=0.98 dph<=0.30 storage_cost<=0.35 inet_down_cost<=0.004` |
| Secrets | R2 credentials and `HF_TOKEN` (a read-only Hugging Face token, added 2026-09-27) are Vast **account** environment variables; they reach serverless containers |

Why the filters look like this:

- `dph` only checks the GPU price. 100 GB of disk is added on top, so the GPU
  and storage caps together keep a worker at or below about $0.30/hour.
- `compute_cap>=800` keeps to Ampere or newer; `cuda_max_good>=12.8` avoids
  hosts whose driver cannot run the image's PyTorch (CUDA error 804).
- 24 GB is required: a Draft render peaked at 23.5 GB on an RTX 3090.
- **2026-12-05: raise to `gpu_ram>=30` (not yet applied).** A Full-Story render
  at **High** quality (0.9 MP, the largest tier — more than double Draft's
  0.4 MP) OOM'd on a 24 GB card: `Device limit: 23.52 GiB`, `Free (according
  to CUDA): 1.75 MiB` before the failing clip's allocation. Since even Draft
  already peaked near the ceiling, High quality never had headroom on this
  pool, especially once VRAM accumulates across a multi-clip story (see the
  `extender.py` fix below). `frontend/scripts/update-standard-vram-filter.mjs`
  raises this workergroup's `gpu_ram` filter from 24 to 30 GB; it needs
  `VASTAI_API_KEY` in the environment it's run from, which this session did
  not have, so it has not been executed yet. Existing running workers keep
  their current host until replaced — only future recruitment is affected.
- **2026-12-13: owner decision — keep the Standard minimum at 24 GB.** The live
  `clipweave-minimax-h3` group (endpoint 48853) filters `gpu_ram>=24000`. Do
  not run the 30 GB script; its default is now 24. High quality on 24 GB cards
  relies on the per-clip VRAM reclaim in `extender.py`.
- `cpu_ram>=48` (added 2026-09-27): the worker used 46-54 GB of system RAM in
  the 2026-09-26 tests (ComfyUI keeps the 32B text encoder and offloaded model
  parts in RAM). Many cheap listings have only ~31 GB and are untested. Vast
  offers no way to prefer higher RAM, only a minimum. With it, about 3 verified
  listings matched on 2026-09-27, so a render may wait longer for a GPU.
- `total_flops>=40` (added 2026-09-27): a render took the first ready worker, a
  28 TF RTX A5000, while two 44 TF RTX PRO 4000s were still booting. The
  minimum excludes A5000s and 3090s; with it only 1 listing matched at the
  time, so watch for renders timing out waiting for a GPU.
- Price cap raised from `dph<=0.25` to `dph<=0.30` (2026-09-27) to widen that
  pool: 4 verified RTX PRO 4000 listings matched instead of 1.

## Two motion-fidelity pools

The same worker image serves two separate endpoints. Do not put both model
profiles in one worker group or switch profiles in a running container.

| Studio choice | Worker environment | Diffusion model | Required application configuration |
| --- | --- | --- | --- |
| Standard | H3_RENDER_PROFILE=standard | minimax_h3_ref2va_pruned_int8_convrot.safetensors | Existing endpoint, or VAST_INT8_ENDPOINT_ID / VAST_INT8_ENDPOINT_NAME |
| Enhanced | H3_RENDER_PROFILE=enhanced | minimax_h3_ref2va_pruned_bf16.safetensors | VAST_BF16_ENDPOINT_ID and VAST_BF16_ENDPOINT_NAME; optional VAST_BF16_MAX_WORKERS |

Enhanced needs an 80–96 GB GPU pool. It retains the INT8 Qwen3-VL encoder and
the existing FP16 video VAE, so only the diffusion model changes. Create a
second template/workergroup using the same image and persistent disk, set
H3_RENDER_PROFILE=enhanced in its template environment, then add the BF16
endpoint id and name to Vercel. The Motion fidelity option becomes selectable
only after those environment variables are present. One continued chain must
stay in a single profile; regenerate its chain from the first clip to change
profiles.

### BF16 provisioning checkpoint — 2026-10-08

The BF16 image build succeeded as
`ghcr.io/ddstar1/comfyui_minimax_h3_extender:vast-ac3fd67`. Private template
`756333` (`clipweave-minimax-h3-bf16`) is prepared with
`H3_RENDER_PROFILE=enhanced`, 150 GB disk, and the following effective search
limits: one verified, rentable 80 GB+ GPU; 96 GB+ system RAM; 150 GB disk;
Ampere-or-newer CUDA support; reliability at least 0.98; and all-in worker
price at most $1.20/hour. Its current hash is
`5f39b7c88ab43f191572798e7e482115`.

It is only a template: it has no instance or GPU charge. Creation of the
separate `clipweave-minimax-h3-bf16` endpoint was rejected by Vast because the
account balance was $6.2351 and endpoint number three requires $15.00. Add at
least $8.7649 credit, then create the endpoint with `max_workers=0` and
`cold_workers=0`, create its workergroup from the hash above, and set
`VAST_BF16_ENDPOINT_ID` and `VAST_BF16_ENDPOINT_NAME` in Vercel. Keep it
parked until an Enhanced render requests it.

## How a worker's life looks

1. **Fresh boot:** pull the image (13.7 GB) and download the five MiniMax H3
   models (~56 GB) from Hugging Face, all at once since 2026-09-27, then start
   ComfyUI and the PyWorker. About 9.5 minutes with parallel downloads (17 to 30
   minutes before), depending on the host's network.
2. **Ready, then cold:** with no load, Vast stops the worker within minutes. A
   stopped worker keeps its disk, so it costs only storage (about $0.03/hour).
3. **Wake:** a render wakes the stopped worker. The models are already on disk
   (`[ClipWeave] Model cached` in the log), so it accepts the job in about 20 s
   and a 10 s Draft clip finishes in about 3 minutes.
4. **Warm window, then idle:** the worker stays running for `inactivity_timeout` (10 minutes) after the last render, so follow-up renders start instantly; then Vast stops it. A stopped worker can lose its GPU to another renter, which would require a fresh boot for the next render.
5. **Cleanup:** after 30 minutes with no renders or recent voice generation, `GET /api/cron/vast-cleanup`
   parks both endpoints (`max_workers=0`) and destroys their stopped or running workers so Vast does
   not boot replacements. The next video render or voice request unparks its own endpoint and pays a fresh boot.

A stopped worker can only resume on the same GPU. If Vast gives that GPU to
someone else, it starts a new worker instead (a fresh boot). Once, Vast started
a new instance, removed it, and then resumed the cold worker, adding about six
minutes of wait.

## Model download (worker vast-8a04ef0, 2026-09-27)

All five models download at once with `HF_TOKEN` (a Vast account environment
variable); any file that fails is retried one at a time. First measured fresh
boot (RTX PRO 4000, Utah): created 05:47:26, image pulled by 05:48:56, models
ready in 468 s, worker idle at 05:57:03, about 9.5 minutes in total, against
17-24 minutes for earlier fresh boots that downloaded one file at a time. No
429s and no retries. The diffusion model (the largest file) sets the pace.

## Per-render records

Each Vast render's `worker_metadata` records `vast_market` (when it queued: how
many marketplace offers matched the worker filter, the cheapest price, GPU types,
and how many endpoint workers were running or stopped), and on hand-off
`waiting_ms`, `cold_boot_ms` (equal to the wait when no worker was running,
otherwise 0), `vast_assigned_at`, `vast_rate_cents_per_hour` and `vast_worker`
(instance and machine id, GPU, VRAM, system RAM, TF, reliability, location,
price). The owner sees these under Details in `/admin` (added 2026-09-27).

## Inspecting

All calls use the account key from `VASTAI_API_KEY`
(`frontend/.env` locally, Vercel production). Never print it.

```bash
# Instances (the v0 instances endpoint is deprecated)
curl -s -H "Authorization: Bearer $VASTAI_API_KEY" https://console.vast.ai/api/v1/instances/

# Endpoint and workergroup settings
curl -s -H "Authorization: Bearer $VASTAI_API_KEY" https://console.vast.ai/api/v0/endptjobs/
curl -s -H "Authorization: Bearer $VASTAI_API_KEY" https://console.vast.ai/api/v0/workergroups/

# Container logs: returns a result_url to download a few seconds later.
# The trailing slash is required.
curl -s -X PUT -H "Authorization: Bearer $VASTAI_API_KEY" -H "Content-Type: application/json" \
  https://console.vast.ai/api/v0/instances/request_logs/<instance_id>/ -d '{"tail":"200"}'
```

The endpoint's workers are labelled `clipweave-minimax-h3:38350:48221`. SSH
works on most hosts with the address shown in the instance listing
(`ssh -p <ssh_port> root@<ssh_host>`); ComfyUI can be reached through a tunnel
(`-L 8188:localhost:8188`). Some hosts' SSH gateways fail; use the log API
there instead.

Useful log markers: `[ClipWeave] Downloading model:` / `Model cached:`,
`Starting Worker Server`, `POST /generate/async ... 202`,
`[ClipWeave] Restored motion context from R2`, `Render finished in`,
`Video delivered`.

## Changing things

- **Worker image.** Push to `main` in `workers/video-render`; the "Build Vast
  serverless image" workflow publishes `vast-<short sha>`. Then update the
  template's `image` (`PUT /api/v0/template` with its `hash_id`). Editing a
  template changes its `hash_id`, so also update the workergroup's
  `template_hash` (`PUT /api/v0/workergroups/48221`, which also needs
  `endpoint_id` and `endpoint_name`). Existing stopped workers keep their old
  image; destroy them so replacements boot with the new one.
- **Worker limit.** `VAST_MAX_WORKERS` on Vercel (used when unparking) and the
  endpoint's `max_workers` (`PUT /api/v0/endptjobs/38350/`).
- **Price cap.** The workergroup's `search_params` string.
- **Customer pricing.** `VAST_PROFIT_CENTS` on Vercel; the $0.50 hold (also the
  minimum available balance to start) is a constant in `src/app/api/renders/route.ts`.
  From the October 5, 2026 launch through November 1, waitlist accounts use
  `VAST_WAITLIST_PROFIT_CENTS` (default 3) instead. The completion callback
  charges recorded cold-start and render time at the selected host's rate.
- **Idle time before cleanup.** `VAST_COLD_WORKER_IDLE_MINUTES` (shared pool default 20). Dedicated rentals have a 10-minute account-wide idle limit and are destroyed by the cleanup sweep.
- **Stop all Vast spending now.** Set the endpoint's `max_workers` and
  `cold_workers` to 0, then destroy the instances listed for the endpoint.
  Stopping an instance still bills its disk; destroying does not.

## Known limits

- A queued render is handed off by a self-renewing dispatcher (three-minute
  windows chained through `/api/renders/dispatch`), so it does not need an open
  page even through a 10-30 minute fresh boot. Vast only keeps booting a worker
  while router requests keep arriving: when the chain broke once, Vast
  cancelled the half-booted worker. After an hour without a worker the job is
  refunded.
- **Why a cold worker often cannot be resumed** (diagnosed 2026-09-25 from the
  workergroup log, `POST https://run.vast.ai/get_autogroup_logs/` with
  `{"id": 48221, "api_key": ...}`): stopping an instance releases its GPU to
  the marketplace, and cheap GPUs on busy multi-GPU hosts are re-rented within
  minutes. The log then shows `stopped -> unavail (cold worker reported
  unavailable)`, the host has no free GPU (`bundles` search on its
  `machine_id` returns nothing), and a stopped instance can only restart on
  its own machine, so Vast recruits a fresh worker (10-20 minute boot). When a
  GPU frees up it logs `unavail -> stopped (cold worker available again)`,
  resumes the cold worker in seconds (`has loaded before`) and destroys the new
  one. Keeping a worker active for a while after renders (`inactivity_timeout`)
  or always (`min_load > 0`) avoids this at the cost of GPU time.
- Standard and High quality have not been tested on 24 GB GPUs.
- **Resolution test, 2026-09-26.** Renders use 15 steps (was 10). A 10 s Draft
  at 0.2 MP (608x352) on an RTX PRO 4000 (24 GB) used about 19 GB of VRAM
  (about 5 GB free) at about 19 s per step, then the container restarted at
  step 8 of 15 with no out-of-memory error in the log. The likely cause is the
  container's RAM cap (89 GB on that host), since ComfyUI keeps the 32B text
  encoder and the model in RAM; a host fault is also possible. Resolutions were
  reverted to 0.08 / 0.2 / 0.4 MP. A retest on the same host passed (peak
  46 GB RAM of 85, no OOM kills), so the crash was a host fault. Standard at
  0.4 MP (832x480) then passed too: 18.5 GB VRAM peak, 53 GB RAM, 15 steps in
  10:01, about 11 minutes end to end. Shipped: Draft 0.2, Standard 0.4,
  High 0.6 MP (1024x576): tested too, 15.5 GB VRAM, 54 GB RAM peak, 15 steps
  in 16:43 (67 s/step), about 18 minutes end to end.
- **RTX 5090 (32 GB) comparison, 2026-09-26.** The same High 0.6 MP clip on an
  RTX 5090 ($0.57/h with disk): 15 steps in 6:17 (25 s/step), 434 s on the GPU
  versus 1047 s on the RTX PRO 4000, so about 2.4x faster for about the same
  GPU cost per clip (~7 cents). A fresh 5090 boot took 24 minutes. The
  workergroup was returned to the 24 GB filter afterwards; switching GPU class
  is an owner decision (warm idle time costs about 2.5x more per hour).
- **Renders started from a local dev server** keep their GPU request alive
  through the page's status polling. When the laptop running it went offline
  mid-boot, the ready worker never received the job and it timed out after an
  hour. Run GPU tests from production (www.clipweave.xyz).
- **A worker that dies mid-render** never calls back. The hourly cleanup fails
  and refunds any Vast job with no progress for 30 minutes; before 2026-09-26
  such jobs stayed running forever and blocked idle-worker cleanup.
- The pricing path has not been exercised on a paying account.

## 2026-10-11 follow-up

Startup display commit 87ba09a passed Vercel deployment. Same-worker log gaps retain the known startup phase with checking-progress text and hide stale percentages. Model file numbers identify concurrently downloaded files, not completed-file counts. This change does not require rebuilding the worker.

A subsequent render reached step 20/22, then lost heartbeats and progress. Provider stop observations began at 07:45:02 UTC; the application failed/refunded it at 07:50:03 UTC. Instance 55351923 was unavailable at investigation and its log endpoint reported no such container. The actual shutdown cause is unresolved; retain worker and daemon logs before disposal on future incidents.
