import { CREDITS_EXHAUSTED_MESSAGE } from "./credit-support.ts";
export function generatedAudioDetails(path: string | null | undefined) {
  const dialogue = path?.match(/\/dialogue-([0-9a-f-]{36})-(\d+)-(\d+)\.m4a$/);
  if (dialogue) return { kind: "dialogue" as const, clipId: dialogue[1], start: Number(dialogue[2]) / 1000, end: Number(dialogue[3]) / 1000 };
  const narration = path?.match(/\/(?:elevenlabs-)?narration-([0-9a-f-]{36})\.m4a$/);
  return narration ? { kind: "narration" as const, projectId: narration[1] } : { kind: "music" as const };
}

export class ElevenLabsError extends Error {
  readonly status: number;
  confirmedRejection = false;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}
function providerFailure(status: number, code = "") {
  if (status === 401) return new ElevenLabsError("The ElevenLabs API key is invalid or missing a required permission. Check the server configuration.", 503);
  if (/maximum_voices|voice_limit|voice_slots/.test(code)) return new ElevenLabsError("Your ElevenLabs voice slots are full. Remove an unused voice in ElevenLabs before creating another.", 409);
  if (status === 402 || /quota_exceeded|insufficient|credits|payment/.test(code)) return new ElevenLabsError(CREDITS_EXHAUSTED_MESSAGE, 402);
  if (status === 403) return new ElevenLabsError("Your ElevenLabs key or plan does not allow this action. Check its API permissions and subscription.", 403);
  if (status === 429) return new ElevenLabsError("ElevenLabs is busy or has reached its concurrency limit. Wait before trying again.", 429);
  if (status === 404) return new ElevenLabsError("This ElevenLabs voice or model is unavailable. Refresh the available voices and choose again.", 409);
  return new ElevenLabsError(status >= 500 ? "ElevenLabs did not confirm the result. This request will not be submitted again automatically; check your ElevenLabs history before starting another." : "ElevenLabs rejected these settings. Check the description, text, voice and model.", status >= 500 ? 503 : 400);
}

export function elevenProviderError(status: number, code = "") {
  const error = providerFailure(status, code);
  error.confirmedRejection = status < 500;
  return error;
}
