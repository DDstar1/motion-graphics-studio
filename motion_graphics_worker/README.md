# ClipWeave Motion Graphics Worker
Last updated: 2026-12-18

This is a separate build context for the future Motion Graphics VPS. It accepts
an authenticated render job containing a generated Remotion source archive,
validates and extracts the files, then renders them in a disposable container.
It does not deploy itself or change the existing video processor.

## Build and run when the VPS is ready

Install Docker Engine and Compose on the VPS, copy `.env.example` to `.env`,
set a long random `MOTION_WORKER_API_KEY`, then run:

```sh
docker compose -f compose.yaml up --build -d
```

Create the directories named by `MOTION_HOST_DATA_DIR` and
`MOTION_HOST_SCRATCH_DIR` before starting. They must be absolute host paths;
the API container and host Docker daemon share them so sandbox bind mounts
resolve correctly. Restrict their permissions to the worker service account.

The API listens only on `127.0.0.1:8010`. Keep it behind an HTTPS reverse
proxy and expose it only to the ClipWeave server. The API container needs the
Docker socket to launch sandboxes; treat it as a privileged service, keep it
private, and do not give users its key. The render sandbox gets no Docker
socket, network, capabilities, or write access to its source. It has CPU,
memory, process, temporary disk and wall clock limits.

The renderer image pins Remotion/React/TypeScript versions. Generated
`package.json` files are ignored and no project dependency installation or
network access occurs. Source archives are limited to 100 files, 2 MB per source
or image file (25 MB for narration), and 48 MB compressed or expanded.
A render is unique per owner, project,
and revision. Re-submitting the same revision and source hash is idempotent;
different source for an existing revision is rejected.

## API

- `GET /healthz` is liveness only.
- `POST /v1/jobs` requires `Authorization: Bearer <MOTION_WORKER_API_KEY>` and
  fields described by `RenderRequest` in `app/main.py`.
- `GET /v1/jobs/{job_id}` returns status, progress, attempts and a bounded error.
- The application supplies a short-lived signed R2 upload URL per revision.
  The worker streams the completed MP4 straight to private R2; it never returns
  the video through the app or browser. The app serves an owner-scoped signed
  playback URL after checking project ownership.

The generated project entry contract is `src/index.ts` registering a
composition named `Motion` from `src/Root.tsx`. `render-input.json` is mounted
beside the source. Use only local assets included in the archive because the
sandbox has no network. Reference images and narration should be downloaded by
the trusted app and bundled before job submission.

## Current integration boundary

The worker is wired to the ClipWeave Motion Graphics API. The app creates
timestamped narration, plans and source, bundles private assets, submits jobs,
polls status, stores revisions and render diagnostics, and makes up to two
automatic OpenAI repair revisions. The worker uploads output directly to R2
through an app-signed, short-lived upload URL. The database migrations and app
environment settings listed in `docs/motion-graphics/README.md` are still
required before a deployment can use the feature.

## Local checks

Per the repository root `AGENTS.md`, do not run this image, Docker, Remotion,
Chromium or real renders on the developer computer. Static Python syntax checks
and synthetic unit tests are appropriate:

```sh
python -m py_compile app/main.py
python -m unittest discover -s tests -v
```

These checks validate source archive paths, checksums, entry files and a
synthetic 3 MB narration asset. They do not start Docker or call providers.

## Handoff for another Codex/Claude agent

Use this checklist when continuing the deployment. Do not print or copy any
`.env` values into chat, logs or source control.

1. From `frontend/`, run `npx tsc --noEmit`, targeted ESLint for
   `src/app/api/motion-graphics`, `src/lib/server/motion-graphics*.ts` and
   `src/components/motion-graphics-project.tsx`, the two project-intent tests,
   and `npm run build`.
2. From this folder, run the Python checks above. Do not build or run the real
   Remotion image on the developer computer; build and render on hosted CI or
   the target VPS only.
3. Before the app deployment, confirm both migration files from the motion
   graphics guide are applied, and app-server `MOTION_WORKER_URL` and
   `MOTION_WORKER_API_KEY` are set. The app must keep the key server-only.
4. On the VPS, configure matching worker key and data/scratch directories,
   build Compose, then verify authenticated `/healthz` and a synthetic source
   render. Confirm the video lands in private R2 and app status returns an
   owner-scoped playback link.
5. Prompt-routing examples to check in a network-enabled app environment:
   animated infographic/kinetic typography → `motion_graphics`; acted cinematic
   scene → `scene`; supplied narration with illustrative footage → `narration`;
   generic company video → `unclear` with one format question. If outbound
   OpenAI access fails, report that live classification was not tested; the
   local contract tests use mocked completions and must not be described as an
   AI accuracy test.
6. Test narration and a full render in a user project only with explicit
   narration-generation consent. Use short synthetic copy and references, and
   confirm source repair diagnostics and each immutable version are visible.

The current workspace has no live OpenAI connectivity; a direct classification
request was refused at the network connection. The API key is configured, but
the model's real prompt decisions have not been verified from this environment.

<!-- Pushing worker image -->
