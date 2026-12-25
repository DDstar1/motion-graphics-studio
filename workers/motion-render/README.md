# Motion Graphics Worker — Vast.ai GPU image

Last updated: 2026-12-26

Flattened single-container Remotion worker for on-demand Vast.ai GPU instances.
Any number of users can render simultaneously — each render gets its own instance.

## Current deployment status (2026-12-25)

- **Endpoint**: 50592 (`clipweave-motion-render`), `endptjobs` API
- **Docker image**: `ghcr.io/ddstar1/clipweave-motion-vast:latest` (public)
- **GPU type**: Verified hosts, GTX 1070 Ti class, ≤$0.15/hr
- **Worker provisioning**: ✅ **Auto-provisioning implemented** (commit `70954e3`)
  - `resolveMotionWorker()` now automatically rents GPU instances on demand
  - Searches Vast for verified machines under $0.15/hr, boots Docker, waits for health
  - Renders go from "queued" → "rendering" → "done" with no manual intervention
- **Known issues**:
  - Many Vast hosts (even verified ones) don't expose container ports to the
    internet. The worker URL needs to be saved at submit time and reused for
    polling (implemented in `motion-graphics-worker.ts` via `worker_url` column).
  - The worker reports progress as 0→5→100 only (no intermediate percentages
    during Remotion rendering). To add real progress, parse Remotion's stdout
    for frame progress in `_run_render()` and update the SQLite `progress` column.
  - **Render failures stay "Queued" in DB**: When worker returns error (e.g.,
    `ReferenceError: Motion is not defined`), state endpoint silently fails to
    update status because polling can't reach the worker. Need durable repair
    flow (see "Render error recovery" below).

## Render error recovery (2026-12-25) — IN PROGRESS

**Problem:** Version 5 render failed with `ReferenceError: Motion is not defined`
but database still shows "Queued" because polling didn't catch the failure.

**Solution design:** Background repair service + worker callback
1. Worker sends render failure via callback (new endpoint on app)
2. App logs failure to `comfyTR_motion_graphics_versions.error` (already done)
3. Repair service (runs on backend/edge) detects failure immediately
4. Resends to model with error + source + original brief → regenerated code
5. Validates new code, then resubmits to Vast worker
6. UI shows "Fixing error" → "Ready" or "Failed after retry"

**What's NOT implemented yet:**
- Worker callback endpoint to report failures (FastAPI needs new `POST /v1/callbacks`)
- Repair service job queue (needs edge function or backend task)
- UI states for "Checking code" / "Fixing error" / "Failed after repair"
- Retry limit (should be max 2 attempts before giving up)
- Coordination to prevent concurrent repairs on same version

**Next agent:** Start with `frontend/src/app/api/motion-graphics/repair/route.ts` →
edge function that polls for failed versions, calls OpenAI to regen, validates,
resubmits to worker via `submitMotionRender()`. Add Supabase trigger or cron
to invoke it every 10 seconds (or use edge function scheduler).

## How it differs from the VPS version

| | VPS (`motion_graphics_worker/`) | Vast (`workers/motion-render/`) |
|---|---|---|
| Architecture | Docker-in-Docker: API spawns networkless sandbox containers | Single container: API runs Remotion directly |
| Isolation | Full container sandbox per render | Process-level (timeout, path validation) |
| Scaling | One box, queued renders | One instance per render, unlimited concurrency |
| Cost | Fixed monthly VPS | Pay per render-minute (~$0.03-0.05 per 30s video) |
| Docker socket | Required | Not needed (Vast compatible) |

## Image contents (~800 MB)

- Node 22 + Chromium + FFmpeg + fonts (rendering)
- Remotion 4.0.550 + React 19 + TypeScript 5.9 (framework)
- Python 3 + FastAPI + uvicorn (API)

## Vast search filters

```
num_gpus = 1  cpu_cores >= 4  cpu_ram >= 4  disk_space >= 5  dph_total <= 0.15  inet_down >= 100  verified = true  direct_port_count >= 1
```

CLI:
```sh
vastai search offers 'num_gpus = 1 cpu_cores >= 4 cpu_ram >= 4 disk_space >= 5 dph_total <= 0.15 inet_down >= 100 verified = true direct_port_count >= 1' --order "dph_total"
```

## Build and push

```sh
cd workers/motion-render
docker build -t clipweave-motion-vast:latest .
docker tag clipweave-motion-vast:latest <registry>/clipweave-motion-vast:latest
docker push <registry>/clipweave-motion-vast:latest
```

## Environment variables

### Worker container (set in Vast template)

| Variable | Required | Description |
|---|---|---|
| `MOTION_WORKER_API_KEY` | Yes | Set to the Vast endpoint's own API key |
| `MOTION_DB_PATH` | No | SQLite job database (default `/data/motion-jobs.sqlite3`) |
| `MOTION_WORK_DIR` | No | Scratch directory for renders (default `/scratch`) |

### App (frontend `.env`)

| Variable | Required | Description |
|---|---|---|
| `VASTAI_API_KEY` | Yes | Vast account API key (shared with video renderer) |
| `VAST_MOTION_ENDPOINT_ID` | Yes | Vast serverless endpoint ID for this worker |

## API (same as VPS version)

- `GET /healthz` — liveness check (public)
- `POST /v1/jobs` — submit a render (requires Bearer token)
- `GET /v1/jobs/{job_id}` — poll render status (requires Bearer token)

## Vast serverless deployment

### 1. Build and push the Docker image

```sh
cd workers/motion-render
docker build -t <registry>/clipweave-motion-vast:latest .
docker push <registry>/clipweave-motion-vast:latest
```

### 2. Create a Vast serverless endpoint

On [console.vast.ai](https://console.vast.ai):

1. Go to **Endpoints** → **Create Endpoint**
2. Set the Docker image to `<registry>/clipweave-motion-vast:latest`
3. Set exposed port to `8000`
4. Add env var: `MOTION_WORKER_API_KEY` = (the endpoint's API key, copied after creation)
5. Use the search filters above for CPU instances
6. Note the **Endpoint ID** from the URL or settings

### 3. Configure the app

Add to your frontend `.env`:

```
VAST_MOTION_ENDPOINT_ID=<endpoint-id>
```

`VASTAI_API_KEY` should already be set (shared with the video renderer).

### Render flow (with auto-provisioning)

1. App receives a render request from a user
2. `resolveMotionWorker()` automatically:
   - Checks for any running instance with label `clipweave-motion:50592`
   - If found, health-checks it and returns the direct URL
   - If NOT found, rents cheapest verified GPU under $0.15/hr, waits for boot
3. App submits the render job to the worker's `/v1/jobs` and saves the
   resolved `worker_url` in the `comfyTR_motion_graphics_versions` row
4. Worker renders Remotion → validates → uploads MP4 to R2 or reports error
5. App polls `/v1/jobs/{id}` using the **saved** `worker_url` (avoids
   re-resolving, which can fail if the port lookup is flaky)
6. On error: Repair service detects failure and resubmits corrected code
7. Worker stays running until idle timeout (10 min), then Vast auto-terminates it

## Pricing

Users are charged a **flat ₦500** per motion graphics render, regardless of duration.
This is deducted from their wallet balance before the render starts.

### Infrastructure cost breakdown

| Item | Cost |
|---|---|
| Vast CPU instance | ~$0.03-0.05/hr |
| Render time (30s video) | ~10-15 min |
| **Infra cost per render** | **~$0.01-0.02** |
| Cold start | ~20-30s (800 MB image pull) |

The ₦500 flat fee covers the Vast compute, R2 storage, OpenAI generation
costs (Luna planning + Astra source + optional scene images), and optional
fal.ai scene video generation with margin.

## Scene video generation (optional, via fal.ai)

Scene backgrounds can optionally be animated into short video clips using
MiniMax H3 via fal.ai's hosted API, turning static Ken Burns images into
actual moving footage.

| Model | Resolution | Per second | 5s clip | 4 scenes |
|---|---|---|---|---|
| **H3-Max-Turbo** (recommended) | default | $0.025 | $0.125 | $0.50 |
| H3 base | 480P | $0.05 | $0.25 | $1.00 |
| H3-Max | default | $0.05 | $0.25 | $1.00 |

**Flow:** scene image (gpt-image-2.5-flare) → fal.ai image-to-video
(MiniMax H3-Max-Turbo) → 5s clip per scene → Remotion `<Video>` component.

**API:** `POST https://queue.fal.run/minimax/h3-max-turbo/image-to-video`
with `Authorization: Key $FAL_KEY`. Async: submit → poll status → download
result URL. See https://fal.ai/docs/documentation/model-apis/overview.md.

**Environment:** `FAL_API_KEY` in `frontend/.env`.
