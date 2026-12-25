import "server-only";
import { adminClient } from "./admin.ts";
import { platformElevenMappings } from "../platform-eleven-voices.ts";
import { elevenConfigured, elevenVoices, elevenRequest } from "./elevenlabs.ts";
import { elevenNarrationAvailable } from "./elevenlabs-budget.ts";
import { ELEVEN_UNAVAILABLE } from "../narration-workflow.ts";
import { readElevenVoiceState } from "./elevenlabs-voices.ts";
import { ElevenLabsError } from "../elevenlabs.ts";

type PublicVoice = {
  id: string;
  name: string;
  previewUrl?: string;
  platformVoiceId?: string;
  internalVoiceId?: string;
};
let cached: { until: number; voices: PublicVoice[] } | undefined;
export async function publicNarrationVoices(): Promise<PublicVoice[]> {
  if (cached && cached.until > Date.now()) return cached.voices;
  const approved = new Set(
    (process.env.ELEVENLABS_PUBLIC_VOICE_IDS ?? "")
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean),
  );
  const provider = await elevenVoices();
  const db = adminClient();
  const [platform, receipts] = await Promise.all([
    db
      .from("comfyTR_platform_voices")
      .select("id,name,voice_description,elevenlabs_voice_id,elevenlabs_sync_status")
      .eq("status", "ready"),
    db
      .from("comfyTR_user_voices")
      .select("runpod_job_id,voice_description")
      .eq("status", "ready")
      .like("runpod_job_id", 'elevenlabs:%"platformVoiceId"%')
      .order("completed_at", { ascending: true }),
  ]);
  if (platform.error) throw platform.error;
  if (receipts.error) throw receipts.error;
  const shared = platformElevenMappings(
    platform.data ?? [],
    receipts.data ?? [],
    new Set(provider.map((v: { id: string }) => v.id)),
  );
  const migrated: PublicVoice[] = (platform.data ?? []).flatMap(voice => {
    if (voice.elevenlabs_sync_status !== "ready") return [];
    const pv = provider.find((item: { id: string }) => item.id === voice.elevenlabs_voice_id);
    if (!pv) return [];
    return [{ id: voice.elevenlabs_voice_id, name: voice.name, platformVoiceId: voice.id,
      ...(pv.previewUrl ? { previewUrl: pv.previewUrl } : {}) }];
  });
  const voices: PublicVoice[] = [
    ...migrated,
    ...shared.filter(voice => !migrated.some(item => item.platformVoiceId === voice.platformVoiceId)).map((voice) => {
      const previewUrl = provider.find((item: { id: string }) => item.id === voice.id)?.previewUrl;
      return { ...voice, ...(previewUrl ? { previewUrl } : {}) };
    }),
    ...provider
      .filter(
        (voice: { id: string; category: string }) =>
          (voice.category === "premade" || approved.has(voice.id)) &&
          !shared.some((v) => v.id === voice.id) && !migrated.some(v => v.id === voice.id),
      )
      .map((voice: { id: string; name: string; previewUrl?: string }) => ({
        id: voice.id,
        name: voice.name,
        ...(voice.previewUrl ? { previewUrl: voice.previewUrl } : {}),
      })),
  ];
  cached = { until: Date.now() + 60000, voices };
  return voices;
}
export async function ownedNarrationVoices(owner: string): Promise<PublicVoice[]> {
  const { data, error } = await adminClient().from("comfyTR_user_voices")
    .select("id,name,elevenlabs_voice_id,elevenlabs_sync_status,runpod_job_id").eq("owner_id", owner).eq("status", "ready");
  if (error) throw error;
  return (data ?? []).flatMap(voice => {
    const id = voice.elevenlabs_sync_status === "ready" ? voice.elevenlabs_voice_id : readElevenVoiceState(voice.runpod_job_id)?.voiceId;
    return id ? [{ id, name: voice.name, internalVoiceId: voice.id }] : [];
  });
}

export async function requirePublicNarrationVoice(id: string, owner?: string) {
  const voice = (await publicNarrationVoices()).find(
    (voice) => voice.id === id,
  );
  if (voice) return voice;
  const owned = owner ? (await ownedNarrationVoices(owner)).find(item => item.id === id) : undefined;
  if (owned) {
    await elevenRequest("/v1/voices/" + encodeURIComponent(owned.id));
    return owned;
  }
  throw new ElevenLabsError("Choose an available ElevenLabs narrator.", 409);
}
export async function narrationCatalogue(owner?: string) {
  if (!elevenConfigured())
    return { available: false, message: ELEVEN_UNAVAILABLE, voices: [] };
  try {
    const [available, voices] = await Promise.all([
      elevenNarrationAvailable(),
      owner ? Promise.all([publicNarrationVoices(), ownedNarrationVoices(owner)]).then(([shared, own]) => [...shared, ...own]) : publicNarrationVoices(),
    ]);
    const needPreview = voices.filter(v => !v.previewUrl);
    if (needPreview.length) {
      const allProvider = await elevenVoices();
      for (const v of needPreview) {
        const pv = allProvider.find((p: { id: string; previewUrl?: string }) => p.id === v.id);
        if (pv?.previewUrl) v.previewUrl = pv.previewUrl;
      }
    }
    return {
      available: available && voices.length > 0,
      voices,
      message: available && voices.length ? null : ELEVEN_UNAVAILABLE,
    };
  } catch {
    return { available: false, message: ELEVEN_UNAVAILABLE, voices: [] };
  }
}
