# Narrated Three.js advertising prototype

User-authorized test: create a 27-second portrait Weavemotion ad with real Three.js, using Claude through fal. Source is in `examples/threejs-narration-ad/`; audio/reference media are deliberately excluded from Git and included in the user's separate downloadable project ZIP.

## Result

The generated source passed the source schema/static checks, TypeScript and a full render without manual source repairs. Remotion 4.0.550, `@remotion/three` 4.0.550, React 19.2.0, `@react-three/fiber` 9.4.0 and Three.js 0.180.0 were installed only in an isolated evaluation renderer. A trusted one-second ThreeCanvas control rendered first.

The ad uses procedural rounded product geometry, glossy materials, lights, a perspective camera orbit, textured portrait showcase cards, typography and deterministic particles. Geometry and camera transforms derive from frame numbers. It reuses the approved Roger ElevenLabs v4 Turbo narration and authorized original R2 music; no new speech or music was purchased. Approved narration and real word timings came from the earlier evaluation.

The complete video is H.264/AAC, **1080×1920**, **30 fps**, **27.008 seconds**, **22,339,735 bytes**. Full FFmpeg decoding passed. Six representative frames were reviewed, including the hook, brand reveal, prompt interaction, showcase and final CTA. Audio measured **−17.4 LUFS integrated**, **−4.2 dBFS true peak**. Music is ducked under speech and fades out at the end; no post-render audio mastering was applied.

The render ran in a disposable non-root Cloud Docker container with network disabled, read-only source/dependencies, no provider credentials and requested resource limits, using Chromium's software `swangle` backend. It needed several minutes for 810 frames; this is a compatibility/creative demonstration, not a throughput benchmark or proof that a production GPU is required. No Vast rental or customer wallet charge was created for this test.

## New reported model charges

| Request | Model | Input / completion tokens | Request time | Reported USD |
| --- | --- | --- | --- | --- |
| Plan | Claude Haiku 5.5 | 9,435 / 2,060 | 14.77 seconds | $0.0019735 |
| Source | Claude Sonnet 5.6 | 11,348 / 26,140 | 151.09 seconds | $0.2840960 |

Total reported new LLM charges: **$0.2860695**. The planner passed word-index timing validation on its first response in this test. These charges exclude rendering compute, historical audio/reference costs and earlier transcription.

A separate real production `generateSceneImages` smoke test generated a native 720×1280 Klein portrait image and verified its optimized private R2 copy. Its published-rate estimate is **$0.005**; the image endpoint did not report an actual charge. A repeat verified reuse of that owned R2 image. The ad's 3D sculpture is actual geometry; the Klein still is a separate image-pipeline test, not a replacement for the 3D scene.

## Scope and reproduction

This does **not** enable a production Three.js mode: production workers and source allowlists still need an explicit, tested integration before arbitrary customer projects can use these dependencies. The isolated evaluation harness's `--3d` flag adds the extra dependency contract only for this test. The source uses semantic narration cues and leaves `scenes` unused, so exact approved-plan fidelity has not been established.

The example README explains local assets and rendering. The opt-in `frontend/scripts/evaluate-claude-motion.mjs --dir /absolute/new-evaluation-directory --3d` harness makes paid fal requests and saves IDs/results for safe resume; use a fresh directory for changed inputs. Never execute generated TSX on the credential-bearing host. Do not publish private audio, queue results, signed media URLs or API keys.

Artifacts delivered separately in the task workspace:

- `/workspace/shared/threejs-narration-test/results/weavemotion-threejs.mp4`
- `/workspace/shared/threejs-narration-test/results/storyboard.jpg`
- `/workspace/shared/threejs-narration-test/results/media-validation.json`
- `/workspace/shared/threejs-narration-test/results/audio-analysis.txt`
- `/workspace/shared/threejs-narration-test/weavemotion-threejs-project.zip`

Production provider migration is documented in [MOTION_FAL_MIGRATION.md](MOTION_FAL_MIGRATION.md). The web deployment and package publishing workflows for migration commit `565e3bb` both completed successfully. Its analytics SQL migration still requires the normal Supabase migration process.
