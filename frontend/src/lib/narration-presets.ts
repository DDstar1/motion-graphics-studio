/** Public preset metadata only. fal credentials and generation stay on the server. */
export const NARRATION_TTS_MODEL = "elevenlabs/tts/eleven-v4-turbo";
export const NARRATION_TTS_SETTINGS = { stability: 0.65, similarity_boost: 0.75, language_code: "en", output_format: "mp3_44100_128", timestamps: false } as const;
export const NARRATION_VOICE_PREFIX = "elevenlabs-v4-turbo:";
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
/** Restore an old preset's name in the picker without replacing prepared audio. */
export function currentNarrationPresetId(id: string | null | undefined): NarrationPresetId | undefined {
  const candidate = id?.replace(/^elevenlabs-turbo:/, NARRATION_VOICE_PREFIX);
  return isNarrationPresetId(candidate) ? candidate : undefined;
}
export const NARRATION_PRESETS = NARRATION_PRESET_NAMES.map(name => ({
  id: NARRATION_VOICE_PREFIX + name, name,
  previewUrl: `/voices/v4-turbo/${name.toLowerCase()}.mp3`,
}));
