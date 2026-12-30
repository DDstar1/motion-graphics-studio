# Weavemotion: centre stage

27-second portrait narrated Three.js/Remotion advertising prototype.

- Real Three.js product geometry, lighting, perspective camera orbit and textured showcase cards.
- Claude Haiku 5.5 plan; Claude Sonnet 5.6 generated source through fal.
- Reuses the approved Roger ElevenLabs v4 Turbo narration and original owned music. No new audio generation.
- Frame-driven geometry/camera animation; no remote 3D assets or font requests.
- This isolated test expands dependencies beyond the currently deployed production worker. Production Three.js editing/rendering is not enabled by this prototype.

## Run

Use Node 22+ and Chromium. Run `npm install`, then `npm run studio` to inspect the composition or `npm run render` to export it. If no compatible browser is installed, use Remotion's documented browser installation command. In Cloud, the verified render used `/usr/bin/chromium`, software `--gl=swangle` and an isolated non-root container with networking disabled.

The exact ad brief and narration are in `BRIEF.txt`; runtime props are in `render-input.json`. Assets must be supplied locally in `public/assets`; audio and private reference media are intentionally excluded from Git. The delivered project ZIP includes the authorized assets. To assemble your own fixture, provide narration.m4a, background-music.mp3 and the five WebP references listed in render-input.json. The showcase images already in frontend/public/landing/motion/ and frontend/public/brand/weavemotion-mark.png can be converted to those WebP reference filenames. Keep audio licensed/owned and do not add private media to this public example.

Generated code passed TypeScript and the complete 27.008-second H.264/AAC video rendered successfully without manual source repairs. Full decoding passed at 1080×1920 / 30 fps. Six representative frames were reviewed. Audio: −17.4 LUFS integrated, −4.2 dBFS true peak; no post-render mastering.

Model-reported charges: Haiku $0.0019735, Sonnet $0.284096, total $0.2860695. A separate production Klein image test cost an estimated $0.005. These exclude rendering compute, historical asset/audio costs and earlier transcription. This 3D ad uses actual procedural geometry and existing showcase textures; it does not substitute the Klein still for the 3D scene.

Source uses semantic narration cues and does not consume approved `scenes` props directly; exact scene-plan fidelity has not been established.
