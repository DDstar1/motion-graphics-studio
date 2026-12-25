// November 6, 2026 at midnight in London (GMT).
export const VIDEO_GENERATION_LAUNCH_AT = new Date("2026-11-06T00:00:00.000Z");
export const VIDEO_GENERATION_LAUNCH_MESSAGE = "Video generation launches on November 6. You can still create and plan your stories today.";

export function isVideoGenerationOpen(now = new Date()) {
  return now >= VIDEO_GENERATION_LAUNCH_AT;
}

export function canStartVideoGeneration(isAdmin: boolean, now = new Date()) {
  return isAdmin || isVideoGenerationOpen(now);
}
