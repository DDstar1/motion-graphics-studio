/**
 * Floating tag (owner decision, 2026-12-08). The "Video Render — Slim Vast Image"
 * workflow moves `vast-slim-latest` only after the build passes its cold/warm
 * runtime startup and WhisperX transcription checks, so each new render machine
 * gets the newest tested worker without a code change. For a specific build, pin
 * `vast-slim-<sha12>` instead. Previous digest pin:
 * vast-slim-1e545b12647f@sha256:653ce3f0…a8a7.
 */
export const SUBTITLE_WORKER_IMAGE = "ghcr.io/ddstar1/comfyui_minimax_h3_extender:vast-slim-latest";
/** Pin Weavemotion H3 allocations without modifying provider groups or active workers. */
export function managedRenderWorkerImage(templateImage: string) {
  return templateImage.startsWith("ghcr.io/ddstar1/comfyui_minimax_h3_extender:vast-")
    ? SUBTITLE_WORKER_IMAGE : templateImage;
}
