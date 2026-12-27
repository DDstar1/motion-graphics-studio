# Weavemotion Render Worker

Last updated: 2026-12-26

Flattened Remotion renderer for Weavemotion motion graphics. Runs on Vast.ai CPU instances rented on-demand. No Docker-in-Docker -- Remotion runs directly with Chromium and FFmpeg built into the image.

## Image

`ghcr.io/ddstar1/motion-graphics-studio-worker:latest`

Built from `node:22-bookworm-slim` with:
- Chromium (for Remotion's headless browser)
- FFmpeg (for video encoding)
- Python 3 + FastAPI (for the job API)
- Remotion 4.0.550 + React 19.2.0 (pre-installed in `/opt/renderer/`)

The image is built and pushed by `.github/workflows/publish-packages.yml` on push to `master`.

## How it works

1. The Weavemotion app submits a job via `POST /v1/jobs` with a source archive (Remotion project files) and a signed R2 upload URL
2. The worker extracts the archive, validates file types and sizes
3. The render script (`/usr/local/bin/render-motion`, sourced from `render.sh`) calls the Remotion CLI directly
4. Progress is reported incrementally by parsing Remotion's frame output (regex on `N/M` frame counts)
5. The completed MP4 is uploaded directly to R2 via the signed URL
6. Job status is updated in the worker's local SQLite database

## API

Job and readiness endpoints require `Authorization: Bearer <MOTION_WORKER_API_KEY>`. The liveness endpoint is public.

- `GET /healthz` -- liveness check (no auth required)
- `GET /readyz` -- authenticated readiness check; requires the same bearer key as job submission
- `POST /v1/jobs` -- submit a render job (fields defined by `RenderRequest` in `app/main.py`)
- `GET /v1/jobs/{job_id}` -- poll job status, progress, and error

## File limits

| Type | Max size |
|------|----------|
| `.mp4` video files (animated backgrounds) | 50 MB |
| `public/assets/narration.m4a` (narration audio) | 25 MB |
| All other files (`.tsx`, `.ts`, `.css`, `.png`, `.jpg`, etc.) | 2 MB |

Allowed extensions: `.tsx`, `.ts`, `.jsx`, `.js`, `.json`, `.css`, `.svg`, `.png`, `.jpg`, `.jpeg`, `.webp`, `.mp3`, `.m4a`, `.wav`, `.txt`, `.mp4`

## Render script

`render.sh` (installed as `/usr/local/bin/render-motion`) runs:

```bash
remotion render "$INPUT/src/index.ts" Motion "$OUTPUT" \
  --props="$INPUT/render-input.json" \
  --public-dir="$INPUT/public" \
  --codec=h264 \
  --log=verbose \
  --concurrency=2 \
  --disable-web-security
```

The `--log=verbose` flag is required for the worker to parse frame progress. The worker reads stdout line by line and matches `N/M` patterns to calculate render percentage.

## Progress reporting

The worker updates job progress in its local SQLite DB. The Weavemotion app polls `GET /v1/jobs/{job_id}` and mirrors the progress to the `comfyTR_motion_graphics_versions` table in Supabase. The UI polls the state endpoint to show progress to the user.

Progress stages:
- 5%: job accepted, render starting
- 6-99%: incremental frame progress from Remotion output
- 100%: render complete, MP4 uploaded to R2

## Project entry contract

The generated Remotion project must have:
- `src/index.ts` registering a composition named `Motion` from `src/Root.tsx`
- `render-input.json` mounted beside the source (passed via `--props`)
- All assets in `public/` (images, audio, video files)
- No network access -- all assets must be bundled in the archive
- New app submissions pass `references` as an array of `{ id, file, assetPath }`, with `[]` for no references. Generated code must guard it with `Array.isArray` before using array methods. See the [reference contract and repair handoff](../docs/rendering/MOTION_REPAIR_HANDOFF.md).

## Render-error recovery

The worker reports errors; it does not itself regenerate source. App state polling can initiate one eligible repair attempt. The separate background claim/reserve repair service is unfinished, and completed revisions alone do not prove repair lineage. See the [repair handoff](../docs/rendering/MOTION_REPAIR_HANDOFF.md) for remaining work.

## Deployment

The worker runs on Vast.ai CPU instances inside a serverless endpoint group (ID 50592, name `clipweave-motion-render`). The endpoint group has a built-in `inactivity_timeout` of 600 seconds (10 minutes) that auto-stops idle instances.

The Weavemotion app handles:
- Renting instances via `motion-graphics-worker.ts` (allocateMotionWorker)
- Health checking via `GET /healthz`
- Fallback cleanup via `destroyIdleMotionWorkers()` in the Supabase cron job `weavemotion-vast-cleanup` (every 5 min) and the state polling endpoint

Endpoint group settings: `max_workers: 1`, `cold_workers: 0`, `max_queue_time: 120s`.

## Local checks

Do not run this image, Docker, Remotion, Chromium or real renders on a developer machine. Static checks only:

```bash
python -m py_compile app/main.py
python -m unittest discover -s tests -v
```
