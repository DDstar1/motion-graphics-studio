# MotionWeave

**Motion graphics design & rendering studio** — Build, preview, and render cinematic motion graphics with Remotion.

> **Status**: Separated from ClipWeave ✅ | Docker builds work ✅ | VPS deployment in progress 🚧
> **Last Updated**: 2026-12-25

## Overview

MotionWeave is a minimalist studio for creating and rendering motion graphics projects. Design scenes, manage assets, and render videos—all from one clean interface.

This is a **completely separate product** from ClipWeave (long-form story videos), sharing infrastructure but independent branding and deployment.

## Current Status & Known Issues

### ✅ Completed
- Product separation from ClipWeave
- Separate GitHub repository (`motion-graphics-studio`)
- GitHub Actions workflows (build & deploy)
- Docker image builds successfully
- Supabase database integration
- Hookdeck payment routing (tx_ref prefix: `motionweave_`)
- SSH keys configured for VPS deployment
- DNS configured (`weavemotion.xyz` → 216.158.233.6)

### 🚧 In Progress / Issues
- **VPS Deployment Script**: Failing because deployment helper files aren't in Docker image
  - **Root Cause**: Files need to be copied into `/app/deployment/` during Docker build
  - **Fix**: Ensure COPY statement in Dockerfile works: `COPY deploy-vps.sh retire-vps.sh ...`
  - **Status**: Files exist in `frontend/` directory but Docker build context issue

### 📋 Next Steps for Next Agent
1. **Verify Docker build includes deployment files**
   ```bash
   docker build -t test-motionweave frontend/
   docker run --rm test-motionweave ls /app/deployment/
   ```
   Should show: `deploy-vps.sh`, `retire-vps.sh`, `env-control.py`, `monitor-vps.py`, `retain-vps.py`, `install-env-control.sh`

2. **If files missing**: Check Dockerfile COPY statement in `frontend/Dockerfile` line 20
   - Build context is `frontend/` in GitHub Actions
   - Paths must be relative to that context

3. **If files exist**: Run test deployment to debug actual error
   ```bash
   echo "test" | gzip | /usr/local/sbin/motionweave-deploy-web 2>&1
   ```

4. **Once deployment works**: Test full workflow
   - Push to master → GitHub Actions builds → Deploys to weavemotion.xyz
   - Verify at: `https://weavemotion.xyz/api/healthz`

## Stack

- **Frontend**: Next.js + React (Remotion for video generation)
- **Backend**: Node.js API routes
- **Database**: Supabase (PostgreSQL) — shared with ClipWeave
- **Rendering**: ComfyUI workers + Remotion
- **Infrastructure**: VPS (216.158.233.6) + Vast.ai (GPU workers)
- **Payments**: Flutterwave + Hookdeck (shared merchant, tx_ref routing)

## Quick Start

```bash
# Install dependencies
npm install

# Set up environment
cp .env.example .env.local

# Run dev server
npm run dev
```

Then open **http://localhost:3000**

## Environment Variables

```env
# Supabase
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=

# OpenAI (for code generation)
OPENAI_API_KEY=

# Vast.ai (GPU provisioning)
VAST_API_KEY=
```

## Features

- 🎬 **Motion Graphics Editor** — Design scenes with full code control
- 🎨 **Asset Management** — Upload images, videos, audio
- ⚡ **Smart Rendering** — Distribute jobs to GPU workers
- 🔧 **Auto Repair** — Failed renders regenerate with error context
- 📊 **Real-time Status** — Watch renders progress live

## Directory Structure

```
motion-graphics-studio/
├── frontend/              # Next.js application
│   ├── src/
│   │   ├── app/          # API routes + pages
│   │   ├── components/   # React components
│   │   └── lib/          # Utilities
├── workers/
│   └── motion-render/    # GPU worker for rendering
├── motion_graphics_worker/  # Standalone worker
└── supabase/             # Database migrations
```

## Deployment

**Frontend**: Deploy to Vercel
```bash
vercel deploy
```

**Workers**: Push Docker image to container registry
```bash
docker build -t motion-graphics-studio workers/motion-render/
docker push registry.example.com/motion-graphics-studio:latest
```

## Documentation

- [Motion Graphics API](docs/rendering/)
- [Render Service](docs/rendering/MOTION_REPAIR_HANDOFF.md)
- [Architecture](docs/)

## License

Proprietary — MotionWeave © 2024

---

**Made with** ⚡ at ClipWeave Studios

<!-- Build triggered: 2026-12-25 11:48:41 -->

<!-- Testing auto-deploy -->
