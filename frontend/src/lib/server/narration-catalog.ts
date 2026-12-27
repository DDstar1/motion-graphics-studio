import "server-only";
import { FalAudioError } from "./fal-audio.ts";

type PublicVoice = { id: string; name: string; previewUrl?: string; platformVoiceId?: string; internalVoiceId?: string };

const KOKORO_VOICES: PublicVoice[] = [
  { id: "kokoro:af_heart", name: "Heart (Female)" },
  { id: "kokoro:af_alloy", name: "Alloy (Female)" },
  { id: "kokoro:af_aoede", name: "Aoede (Female)" },
  { id: "kokoro:af_bella", name: "Bella (Female)" },
  { id: "kokoro:af_jessica", name: "Jessica (Female)" },
  { id: "kokoro:af_kore", name: "Kore (Female)" },
  { id: "kokoro:af_nicole", name: "Nicole (Female)" },
  { id: "kokoro:af_nova", name: "Nova (Female)" },
  { id: "kokoro:af_river", name: "River (Female)" },
  { id: "kokoro:af_sarah", name: "Sarah (Female)" },
  { id: "kokoro:af_sky", name: "Sky (Female)" },
  { id: "kokoro:am_adam", name: "Adam (Male)" },
  { id: "kokoro:am_echo", name: "Echo (Male)" },
  { id: "kokoro:am_eric", name: "Eric (Male)" },
  { id: "kokoro:am_fenrir", name: "Fenrir (Male)" },
  { id: "kokoro:am_liam", name: "Liam (Male)" },
  { id: "kokoro:am_michael", name: "Michael (Male)" },
  { id: "kokoro:am_onyx", name: "Onyx (Male)" },
  { id: "kokoro:am_puck", name: "Puck (Male)" },
  { id: "kokoro:am_santa", name: "Santa (Male)" },
];

function falConfigured() { return Boolean(process.env.FAL_API_KEY?.trim()); }

export async function publicNarrationVoices(): Promise<PublicVoice[]> {
  return falConfigured() ? KOKORO_VOICES.map(voice => ({ ...voice })) : [];
}
// Custom ElevenLabs voices are not interchangeable with Kokoro voices.
export async function ownedNarrationVoices(_owner: string): Promise<PublicVoice[]> { void _owner; return []; }
export async function requirePublicNarrationVoice(id: string, _owner?: string) {
  void _owner;
  const voice = KOKORO_VOICES.find(voice => voice.id === id);
  if (!voice) throw new FalAudioError("Choose a new narrator voice from the available voices.", 409);
  if (!falConfigured()) throw new FalAudioError("Voice generation is temporarily unavailable.", 503);
  return { ...voice };
}
export async function narrationCatalogue(_owner?: string) {
  void _owner;
  const voices = await publicNarrationVoices();
  return { available: voices.length > 0, voices, message: voices.length ? null : "Voice generation is temporarily unavailable. You can upload your recorded narration." };
}
