# Weavemotion

**Motion graphics studio** at [weavemotion.xyz](https://weavemotion.xyz) -- a subset of ClipWeave, sharing the same Supabase backend but branded and deployed separately.

Last updated: 2027-01-02

## Architecture

- **Frontend**: Next.js app in `frontend/`, deployed to VPS (216.158.233.6) via Docker blue/green (ports 3004/3005)
- **Database**: Supabase PostgreSQL (project `hjhvtnvffpppzpdzozbq`), shared with ClipWeave
- **Render worker**: Remotion renderer on Vast.ai CPU instances, rented on-demand
- **Media storage**: Cloudflare R2 (private bucket, signed URLs for playback)
- **Payments**: Flutterwave + Hookdeck (tx_ref prefix `motionweave_`)

## Render pipeline

1. User writes a brief describing the video
2. fal ElevenLabs generates voice-over narration, or the user uploads a recording
3. Claude Haiku 5.5 through fal plans scenes (with `durationSeconds` per scene for timing)
4. fal FLUX.2 Klein 4B generates portrait scene images (720×1280, stored as 1080×1920 WebP)
5. fal.ai MiniMax generates animated background videos (480P, ~5s clips) when enabled
6. Claude Sonnet 5.6 through fal generates Remotion source code (TypeScript/React)
7. Source archive submitted to Vast.ai worker for rendering
8. Worker renders MP4 with Remotion and uploads directly to R2

## Worker

Image: `ghcr.io/ddstar1/motion-graphics-studio-worker:latest`

Flattened Remotion renderer -- no Docker-in-Docker. Based on `node:22-bookworm-slim` with Chromium, FFmpeg, Python 3, and Remotion 4.0.550. Runs Remotion directly via `/usr/local/bin/render-motion` shell script. Reports incremental render progress by parsing Remotion's frame output.

Source and Dockerfile are in `motion_graphics_worker/`. The image is built and pushed by `.github/workflows/publish-packages.yml`.

## Worker cleanup

The motion worker runs inside a Vast.ai serverless endpoint group (ID 50592, name `clipweave-motion-render`). The group has a built-in `inactivity_timeout` of 600 seconds (10 minutes) -- Vast automatically stops idle instances after this period. This is the primary cleanup mechanism.

Fallback cleanup layers (in case the endpoint timeout doesn't fire):
- Supabase cron job `weavemotion-vast-cleanup` calls `https://weavemotion.xyz/api/cron/vast-cleanup` every 5 minutes, which runs `destroyIdleMotionWorkers()`
- The state polling endpoint (`/api/motion-graphics/state`) also calls `destroyIdleMotionWorkers()` when no renders are active

Endpoint group settings: `max_workers: 1`, `cold_workers: 0`, `max_queue_time: 120s`. Workers are rented on-demand and destroyed when idle.

## Deployment

Push to `master` triggers GitHub Actions which:
1. Builds the frontend Docker image and deploys to VPS via blue/green swap
2. Builds and pushes the worker Docker image to GHCR

Do NOT use manual SSH deploy -- the GitHub Actions workflow handles everything.

## Directory structure

```
motion-graphics-studio/
  frontend/                  # Next.js application
    src/
      app/                   # Pages + API routes
        api/motion-graphics/ # Motion graphics endpoints (prepare, render, state)
      components/            # React components
      lib/
        server/              # Server-side utilities
          motion-graphics.ts           # Scene planning schema + Claude planner
          motion-graphics-worker.ts    # Vast.ai worker allocation + job submission
  motion_graphics_worker/    # Vast.ai worker (Dockerfile + Python FastAPI app)
    app/main.py              # Worker API and render logic
    render.sh                # Shell script that calls Remotion CLI
    Dockerfile               # Flattened image with Chromium + FFmpeg + Remotion
  supabase/                  # Database migrations
  .github/workflows/         # CI/CD (deploy-vps.yml, publish-packages.yml)
```

## Key files

| File | Purpose |
|------|---------|
| `frontend/src/lib/server/motion-graphics.ts` | Scene planning schema (Zod), Claude structured output for creative plan |
| `frontend/src/lib/server/motion-graphics-worker.ts` | Vast.ai worker allocation, job submission, polling, cleanup |
| `frontend/src/lib/motion-worker-allocation.ts` | Vast.ai rental body (image name, args, env) |
| `frontend/src/app/api/motion-graphics/render/route.ts` | Render submission endpoint, free render tracking |
| `frontend/src/app/api/motion-graphics/state/route.ts` | State polling, worker status, idle cleanup trigger |
| `frontend/src/app/api/cron/vast-cleanup/route.ts` | Cron job for destroying idle Vast instances |
| `frontend/src/components/motion-graphics-project.tsx` | Main project UI component |
| `motion_graphics_worker/app/main.py` | Worker FastAPI app with render logic |
| `motion_graphics_worker/render.sh` | Remotion CLI wrapper script |

## Pricing

- 3 free motion renders per account (tracked in `comfyTR_free_motion_claims`)
- After free renders: N500 per version from wallet balance

## Current state (2026-12-26)

- State polling can attempt one eligible source repair; the separate background repair service remains unfinished. See [repair status and reference contract](docs/rendering/MOTION_REPAIR_HANDOFF.md).
- Animated background videos must NOT be looped in Remotion templates (play once, freeze on last frame)
- Scene planning includes `durationSeconds` so templates know scene lengths
- Incremental render progress is reported (worker parses Remotion frame output)

## Recent implementation notes

- The landing page uses a bright editorial visual system: warm ivory surfaces, near-black type, orange primary actions and restrained blue accents.
- The showcase includes the Charlie's Gym, Tradologie, GlowUp Skincare, SwiftHaul, AuraSound, Weavemotion and Seasonal Suit examples. Videos use portrait frames, single-video playback, reduced-motion support and continuous movement.
- On desktop the showcase is full-viewport width with two stacked infinite rows moving in opposite directions. Each row is 60vh tall and can be dragged horizontally; dragging pauses automatic movement. Mobile keeps the single-row carousel.
- Studio sections are separated into distinct cards with clearer headings, spacing and render controls. The project settings action is available in the top-right, and render options are selected before the narration/scene plan is created.
- The landing copy sells outcomes (attention, recognition, engagement and customer action) rather than only listing tools. The prompt guide is a technical playbook for AI agents, covering the questions to ask and the structure of a reliable Weavemotion brief.
- Users can upload recorded narration, including MP3, WAV, OGG, M4A and FLAC, instead of generating a voice-over. Uploaded audio is transcribed and used as the voice-over where the provider is available.
- The owner admin area includes Weavemotion-only people/activity reporting and a protected Website environment editor. Existing secret values are never displayed; edits run through a restricted host controller and checked blue/green restart.
- The environment controller uses the Weavemotion host paths (`/opt/motionweave-web`, ports `3004/3005`) and service names. This prevents the admin environment page from remaining unavailable after deployment.
- GitHub pushes to `master` run the package publish and VPS blue/green deployment workflows. The VPS deployment has Docker image cleanup guidance because stale images can exhaust the host disk.

## Environment variables

```
NEXT_PUBLIC_SUPABASE_URL
NEXT_PUBLIC_SUPABASE_ANON_KEY
SUPABASE_SERVICE_ROLE_KEY
CHATGPT_KEY              # Optional legacy story/editing tools; not used by Motion Studio
FAL_API_KEY              # Claude planning/source, Klein images, speech/transcription/audio, MiniMax
ELEVENLABS_API_KEY       # Optional legacy ElevenLabs catalogue/cleanup
VASTAI_API_KEY            # Vast.ai GPU/CPU worker provisioning
VAST_MOTION_ENDPOINT_ID   # Vast.ai endpoint for motion workers
R2_ACCESS_KEY_ID          # Cloudflare R2 storage
R2_SECRET_ACCESS_KEY
R2_BUCKET
R2_ENDPOINT
```

## Quick start (local dev)

```bash
cd frontend
npm install
cp .env.example .env.local   # fill in keys
npm run dev
```

Then open http://localhost:3000

## Supabase access

The Supabase MCP connector in this workspace is connected to a DIFFERENT project. To query Weavemotion's database, use the Supabase CLI:

```bash
npx supabase db query --remote hjhvtnvffpppzpdzozbq --read-only "SELECT ..."
```

## License

Proprietary -- Weavemotion 2024

Motion Studio provider migration, recovery and required analytics SQL: [Claude + Klein migration](docs/MOTION_FAL_MIGRATION.md).

### Owner dashboard and Google login

See [Admin, visitor tracking and auth setup](docs/ADMIN_AND_AUTH.md) for the `/admin` account/activity dashboard, private visitor storage, recent showcase additions and shared Supabase redirect configuration.
