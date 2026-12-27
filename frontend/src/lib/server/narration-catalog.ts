import "server-only";
import { FalAudioError } from "./fal-audio.ts";
import { NARRATION_PRESETS } from "../narration-presets.ts";

type PublicVoice = { id: string; name: string; previewUrl?: string; platformVoiceId?: string; internalVoiceId?: string };

function falConfigured() { return Boolean(process.env.FAL_API_KEY?.trim()); }

export async function publicNarrationVoices(): Promise<PublicVoice[]> {
  return falConfigured() ? NARRATION_PRESETS.map(voice => ({ ...voice })) : [];
}
// Only the explicitly supported v4 Turbo presets are offered; custom IDs are not preset IDs.
export async function ownedNarrationVoices(_owner: string): Promise<PublicVoice[]> { void _owner; return []; }
export async function requirePublicNarrationVoice(id: string, _owner?: string) {
  void _owner;
  const voice = NARRATION_PRESETS.find(voice => voice.id === id);
  if (!voice) throw new FalAudioError("Choose a new narrator voice from the available voices.", 409);
  if (!falConfigured()) throw new FalAudioError("Voice generation is temporarily unavailable.", 503);
  return { ...voice };
}
export async function narrationCatalogue(_owner?: string) {
  void _owner;
  const voices = await publicNarrationVoices();
  return { available: voices.length > 0, voices, message: voices.length ? null : "Voice generation is temporarily unavailable. You can upload your recorded narration." };
}
