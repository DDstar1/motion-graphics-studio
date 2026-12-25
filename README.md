# MotionWeave

**Motion graphics design & rendering studio** — Build, preview, and render cinematic motion graphics with Remotion.

## Overview

MotionWeave is a minimalist studio for creating and rendering motion graphics projects. Design scenes, manage assets, and render videos—all from one clean interface.

## Stack

- **Frontend**: Next.js + React (Remotion for video generation)
- **Backend**: Node.js API routes
- **Database**: Supabase (PostgreSQL)
- **Rendering**: ComfyUI workers + Remotion
- **Deployment**: Vercel (frontend) + Vast.ai (GPU workers)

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
