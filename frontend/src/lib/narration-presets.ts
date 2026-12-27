/** Public preset metadata only. fal credentials and generation stay on the server. */
export const NARRATION_TTS_MODEL = "fal-ai/elevenlabs/tts/turbo-v2.5";
export const NARRATION_VOICE_PREFIX = "elevenlabs-turbo:";
export const NARRATION_PRESET_NAMES = [
  "Roger",
  "Aria",
  "Sarah",
  "Laura",
  "Charlie",
  "George",
  "Callum",
  "River",
  "Liam",
  "Charlotte",
  "Alice",
  "Matilda",
  "Will",
  "Jessica",
  "Eric",
  "Chris",
  "Brian",
  "Daniel",
  "Lily",
  "Rachel",
  "Bill",
  "Adam",
] as const;
export type NarrationPresetName = typeof NARRATION_PRESET_NAMES[number];
export const DEFAULT_NARRATION_VOICE_ID = `${NARRATION_VOICE_PREFIX}Roger`;
export type NarrationPresetId = `${typeof NARRATION_VOICE_PREFIX}${NarrationPresetName}`;
export function isNarrationPresetId(id: string | null | undefined): id is NarrationPresetId {
  return NARRATION_PRESET_NAMES.some(name => id === NARRATION_VOICE_PREFIX + name);
}
export function narrationPresetName(id: string): NarrationPresetName | undefined {
  return NARRATION_PRESET_NAMES.find(name => id === NARRATION_VOICE_PREFIX + name);
}
export const NARRATION_PRESETS = NARRATION_PRESET_NAMES.map(name => ({
  id: NARRATION_VOICE_PREFIX + name, name,
  previewUrl: `/voices/turbo/${name.toLowerCase()}.mp3`,
}));
