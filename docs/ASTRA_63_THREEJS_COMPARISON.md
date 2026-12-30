# Astra 6.3 versus the earlier Claude Three.js ad

The user requested a rerun of the same narrated Three.js project using `openai/gpt-6.3-astra` through fal for **both** planning and source generation. This is an isolated comparison; live Studio defaults and production worker dependencies are unchanged.

## Controlled inputs

The 27-second brief, supplied logo/showcase images, Roger narration, existing owned music, exact word timings, schemas, specialist-skill catalogue, source contract, Three.js dependencies and output-token budgets were retained. No new image, speech, transcription or music calls were made. The earlier accepted transcription result was reused. The resulting Astra plan naturally replaces the Claude plan in the source request, so this compares two complete planning/source pipelines rather than isolating only the coding model.

Astra reasoning was enabled for both requests. The earlier Haiku planner used reasoning off and Sonnet source generation used reasoning on. Planner/source budgets remain 9,000 and 32,000 output tokens.

## Results and reported charges

| Pipeline/stage | Model | Input / completion tokens | Observed request seconds | Reported USD |
| --- | --- | --- | --- | --- |
| Earlier plan | Claude Haiku 5.5 | 9,435 / 2,060 | 14.77 | $0.0019735 |
| Earlier source | Claude Sonnet 5.6 | 11,348 / 26,140 | 151.09 | $0.2840960 |
| New plan | GPT-6.3 Astra | 4,842 / 2,535 | 68.69 | $0.1498140 |
| New source | GPT-6.3 Astra | 6,904 / 10,486 | 164.96 | $0.4884740 |

New Astra calls total **$0.638288**, compared with **$0.2860695** for the earlier Haiku/Sonnet pair: approximately 2.23 times the reported LLM cost for this fixture. The Astra usage includes provider-reported cache-write tokens. Charges are taken from returned usage, not inferred from token counts. These figures exclude rendering compute and historical media costs; request wall times include provider queue/processing and are not controlled latency benchmarks.

The Astra planner returned six contiguous scenes covering all 56 narration words correctly on its first attempt. Source generation returned five files, approximately 28.6 KB, with valid JSON/schema and actual required entrypoints. Both generation calls completed on their first attempt. The accepted requests/results were reused when resuming local validation, with no replacement model purchases.

The returned source imported the standard `three/examples/jsm/geometries/RoundedBoxGeometry.js` helper. After inspecting this math/geometry helper in the already-installed Three.js 0.180.0 package, the test-only import allowlist was extended for that exact module. Arbitrary Three.js subpaths, extra packages and remote resources remain disallowed. No generated source edits or repair calls were needed. TypeScript, a representative still, and the complete render passed.

## Video and review

The 1080×1920 composition was rendered at 2/3 scale for a smaller **720×1280**, **30 fps** review video. The full rendered file is **27.008 seconds**, H.264/AAC, **3,630,383 bytes**. The separately compressed, fast-start download is **2,069,232 bytes** (about 2.1 MB); full decoding passed for both files.

Six frames were reviewed at 1.5, 5, 8.5, 12.7, 15.8 and 23.5 seconds. A matched-time comparison uses 1.5, 5, 12.7 and 23.5 seconds from each pipeline. Astra uses larger typography, a more minimal sculptural stage, staged product/play-button transformations and campaign cards appearing later. The earlier Claude version keeps more orbiting showcase cards visible throughout. At some transition instants, outgoing typography moves outside the frame; these stills are not all held layouts.

The original Astra render measured **−16.8 LUFS integrated** and **−4.0 dBFS true peak**, without clipping. No loudness mastering was applied. Both runs use the same narration/music files, but their generated mixes differ: Astra chose constant music volume 0.12, while Claude generated a ducking curve. The shared source instructions request volume 0.12 while the brief requests 0.35, so this prompt conflict should be resolved before making strict audio-compliance comparisons.

Both implementations use semantic word cues and leave the supplied `scenes` prop unused. Exact approved-plan fidelity is therefore unverified. This single sample does not establish general visual superiority, reliability or per-video commercial cost. Production Three.js mode still needs a separate worker/dependency/security integration.

## Reproduction and artifacts

Opt-in paid command from `frontend`, with a fresh evaluation fixture directory:

```sh
NODE_USE_ENV_PROXY=1 node --conditions=react-server scripts/evaluate-claude-motion.mjs \
  --dir /absolute/new-evaluation-directory --3d \
  --planner-model openai/gpt-6.3-astra --source-model openai/gpt-6.3-astra
```

The model flags affect only this evaluation harness; its defaults remain Haiku and Sonnet. Saved IDs/inputs allow unchanged requests to resume safely. Review generated code before executing it, and render only in an isolated container without provider credentials or external networking.

Source and runtime props are in `examples/astra-threejs-narration-ad/`. Private media and queue/job files are excluded from Git. The delivered project ZIP contains the authorized local assets. Node syntax validation, source static/schema checks, TypeScript and full media validation passed; no application runtime code changed in this comparison.

Local delivered artifacts:

- `/workspace/shared/downloads/weavemotion-astra-6.3-threejs-small.mp4`
- `/workspace/shared/downloads/claude-vs-astra-threejs-comparison.jpg`
- `/workspace/shared/downloads/weavemotion-claude-threejs-comparison-small.mp4`
- `/workspace/shared/astra-6.3-threejs-test/weavemotion-astra-6.3-project.zip`
- `/workspace/shared/astra-6.3-threejs-test/results/media-validation.json`
- `/workspace/shared/astra-6.3-threejs-test/results/audio-analysis.txt`

The earlier run is documented in [THREEJS_MOTION_EVALUATION.md](THREEJS_MOTION_EVALUATION.md).
