import { voiceDisplayName } from "./voice-display.ts";
export type PlatformMapping = {
  id: string;
  name: string;
  platformVoiceId: string;
};
/** Only approved platform descriptions can publish a provider identity; clones and personal designs never qualify. */
export function platformElevenMappings(
  platform: { id: string; name: string; voice_description: string }[],
  rows: { runpod_job_id: string | null; voice_description: string }[],
  providerIds: ReadonlySet<string>,
): PlatformMapping[] {
  return platform.flatMap((source) => {
    for (const row of rows) {
      if (
        row.voice_description !== source.voice_description ||
        !row.runpod_job_id?.startsWith("elevenlabs:")
      )
        continue;
      try {
        const state = JSON.parse(row.runpod_job_id.slice(11));
        if (
          state.version === 1 &&
          state.platformVoiceId === source.id &&
          typeof state.voiceId === "string" &&
          providerIds.has(state.voiceId)
        )
          return [
            {
              id: state.voiceId,
              name: voiceDisplayName(source.name),
              platformVoiceId: source.id,
            },
          ];
      } catch {
        /* Invalid receipts cannot publish a voice. */
      }
    }
    return [];
  });
}

export function isPlatformElevenReceipt(value: string | null | undefined) {
  if (!value?.startsWith("elevenlabs:")) return false;
  try {
    const state = JSON.parse(value.slice(11));
    return state.version === 1 && typeof state.platformVoiceId === "string";
  } catch {
    return false;
  }
}
