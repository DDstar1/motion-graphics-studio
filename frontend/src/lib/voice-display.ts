/** Catalogue descriptions belong in help text, not in the name selector. */
export function voiceDisplayName(name: string) {
  return name.split(/\s+[-–—]\s+|,\s+/)[0].trim();
}
