/** ElevenLabs Voice Design bounds (skills/elevenlabs-audio/references/voices.md). */
export const VOICE_DESIGN_DESCRIPTION_MIN = 20;
export const VOICE_DESIGN_SCRIPT_MIN = 100;

const more = (missing: number) => `${missing} more character${missing === 1 ? "" : "s"}`;

/** Why "Generate voice previews" is unavailable, or null when it can run. */
export function voiceDesignBlocker(input: {
  configured: boolean; consent: boolean; name: string; description: string; text: string;
}): string | null {
  if (!input.configured) return "ElevenLabs is not configured.";
  if (!input.name.trim()) return "Add a voice name.";
  const description = input.description.trim().length;
  if (description < VOICE_DESIGN_DESCRIPTION_MIN)
    return `Voice description needs ${more(VOICE_DESIGN_DESCRIPTION_MIN - description)} (minimum ${VOICE_DESIGN_DESCRIPTION_MIN}).`;
  const script = input.text.trim().length;
  if (script < VOICE_DESIGN_SCRIPT_MIN)
    return `Preview script needs ${more(VOICE_DESIGN_SCRIPT_MIN - script)} (ElevenLabs requires at least ${VOICE_DESIGN_SCRIPT_MIN}).`;
  if (!input.consent) return "Tick the permission box to continue.";
  return null;
}
