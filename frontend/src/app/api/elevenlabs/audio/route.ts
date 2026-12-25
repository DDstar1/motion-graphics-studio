import { adminClient } from "@/lib/server/admin";
import { audioRequest, audioEstimate, elevenAudio, elevenConfigured } from "@/lib/server/elevenlabs";
import { budgetedElevenRequest } from "@/lib/server/elevenlabs-budget";
import { elevenAssetId } from "@/lib/server/elevenlabs-id";
import { ElevenLabsError } from "@/lib/elevenlabs";
import { BACKGROUND_SOUNDS_TABLE, soundForClient, type BackgroundSoundRow } from "@/lib/server/background-sounds";
import { normalizeBackgroundAudio } from "@/lib/server/normalize-background-audio";
import { makeRoomForGeneratedSounds } from "@/lib/server/sound-eviction";
import { uploadMedia, downloadMediaBounded, deleteMedia } from "@/lib/server/video-storage";
import { boundedJson, elevenError, elevenOwner } from "../shared";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(request: Request) {
  try {
    const { client, user } = await elevenOwner(request, true);
    if (!elevenConfigured()) throw new ElevenLabsError("Add ELEVENLABS_API_KEY to the server environment before generating audio.", 503);
    const input = audioRequest.parse(await boundedJson(request));
    if (input.kind === "narration") {
      const { data, error } = await client.from("comfyTR_projects").select("id").eq("id", input.projectId).eq("owner_id", user.id).maybeSingle();
      if (error) throw error;
      if (!data) throw new ElevenLabsError("Project not found.", 404);
    }
    if (input.kind === "narration" && /<[^>]+>/.test(input.text)) throw new ElevenLabsError("Eleven v4 does not support SSML. Use bracketed delivery cues instead.");
    const db = adminClient();
    const id = elevenAssetId(user.id, input.kind === "music" ? [input.kind, input.prompt, input.seconds] : [input.kind, input.projectId, input.text, input.voiceId, input.model, input.stability, input.similarity]);
    const path = `r2:audio/background-sounds/${user.id}/${id}/elevenlabs-${input.kind === "narration" ? `narration-${input.projectId}` : "music"}.m4a`;
    const rawPath = `r2:audio/background-sounds/${user.id}/${id}/elevenlabs-source.mp3`;
    const { data: previous, error: readError } = await db.from(BACKGROUND_SOUNDS_TABLE).select("*").eq("id", id).eq("owner_id", user.id).maybeSingle();
    if (readError) throw readError;
    if (previous?.status === "ready") return Response.json({ sound: await soundForClient(previous as BackgroundSoundRow), reused: true });
    let bytes: Uint8Array;
    if (previous) {
      // A completed provider response can be recovered without another paid call.
      try { bytes = await downloadMediaBounded(rawPath, 25 * 1024 * 1024); }
      catch { throw new ElevenLabsError("This audio request is still running or its provider result is unconfirmed. It will not be charged again automatically. Refresh later or check ElevenLabs history.", 409); }
    } else {
      await makeRoomForGeneratedSounds(user.id);
      const { data: reserved, error } = await db.rpc("comfyTR_reserve_background_sound", { p_owner: user.id, p_id: id, p_name: input.name, p_byte_size: 1, p_content_type: "audio/mpeg" });
      if (error?.code === "23505") throw new ElevenLabsError("This audio request has already started. Wait and refresh your library.", 409);
      if (error) throw error;
      if (!reserved) throw new ElevenLabsError("Your sound library is full or too many audio requests are waiting. Finish or remove an unused sound first.", 409);
      const { error: claimed } = await db.from(BACKGROUND_SOUNDS_TABLE).update({ status: "processing", storage_path: path, processing_started_at: new Date().toISOString() }).eq("id", id).eq("owner_id", user.id);
      if (claimed) throw claimed;
      let response: Response;
      try {
        response = input.kind === "music"
          ? await budgetedElevenRequest(id, audioEstimate(input).estimatedCredits * 2, "/v1/music?output_format=mp3_44100_128", { prompt: input.prompt, music_length_ms: input.seconds * 1000, force_instrumental: true, model_id: "music_v1" }, 170000)
          : await budgetedElevenRequest(id, audioEstimate(input).estimatedCredits * 2, `/v1/text-to-speech/${encodeURIComponent(input.voiceId)}?output_format=mp3_44100_128`, { text: input.text, model_id: input.model, voice_settings: { stability: input.stability, similarity_boost: input.similarity } }, 170000);
      } catch (failure) {
        // Confirmed client/provider rejections are safe to retry after fixing the problem.
        // Network errors/5xx are ambiguous; retain the reservation to prevent duplicate charges.
        if (failure instanceof ElevenLabsError && (failure.status < 500 || failure.confirmedRejection)) await db.from(BACKGROUND_SOUNDS_TABLE).delete().eq("id", id).eq("owner_id", user.id).eq("status", "processing");
        throw failure;
      }
      bytes = await elevenAudio(response);
      await uploadMedia(rawPath, bytes, "audio/mpeg");
    }
    const normalized = await normalizeBackgroundAudio(bytes);
    await uploadMedia(path, normalized.bytes, "audio/mp4");
    const { data: sound, error: saved } = await db.from(BACKGROUND_SOUNDS_TABLE).update({ status: "ready", storage_path: path, duration: normalized.duration, byte_size: normalized.bytes.byteLength, content_type: "audio/mp4" })
      .eq("id", id).eq("owner_id", user.id).select("*").single();
    if (saved) throw saved;
    await deleteMedia([rawPath]).catch(() => {});
    return Response.json({ sound: await soundForClient(sound as BackgroundSoundRow), reused: Boolean(previous), estimate: audioEstimate(input) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return elevenError(error); }
}
