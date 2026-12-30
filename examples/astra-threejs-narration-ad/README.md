# Astra 6.3: the same narrated Three.js ad

This comparison uses `openai/gpt-6.3-astra` through fal for both the planner and Remotion source. The brief, narration, word timings and original owned assets match the earlier Claude test. No new speech, music, transcription or images were purchased.

Use Node 22+, install with `npm install`, and run `npm run studio`. `npm run render` exports the 1080×1920 composition with Chromium software WebGL. The delivered review video is scaled to 720×1280 to keep the download small. Assets belong in `public/assets`. Private voice/music files are deliberately excluded from Git; the separately delivered project ZIP includes the authorized local media. Supply your owned narration.m4a and background-music.mp3 plus the five WebP reference files listed in render-input.json. Existing public showcase/brand images can be converted from frontend/public/landing/motion/ and frontend/public/brand/.

Returned source passed schema/static checks and TypeScript. The test allowlist was extended only for the inspected RoundedBoxGeometry helper bundled in the existing Three.js 0.180.0 package. No generated source repairs or new model calls were needed for that adjustment.

New reported fal LLM charges: planning $0.149814 and code $0.488474, total $0.638288. This excludes rendering compute and historical media costs. The earlier Haiku + Sonnet pair reported $0.2860695. One sample cannot establish general model quality or reliability.

Both outputs use semantic word cues rather than reading the approved scenes prop, so exact scene-plan fidelity is unverified. The shared generator's background-audio guidance asks for 0.12 volume while the brief asks for 0.35; Astra chose 0.12, whereas Claude used its own ducking curve. The same music file is used, but the mixes differ.

This is a test project. Production Three.js mode and production model defaults are unchanged. Full decoding passed for the 27.008-second H.264/AAC render at 720×1280 / 30 fps. The 2.1 MB download also passed decoding. Six representative frames were reviewed. Audio measured −16.8 LUFS integrated and −4.0 dBFS true peak. See docs/ASTRA_63_THREEJS_COMPARISON.md in the repository for the measured comparison.
