import { publicNarrationVoices } from "@/lib/server/narration-catalog";
import { createHash } from "node:crypto";
import { adminClient } from "@/lib/server/admin";
import { designRequest, saveVoiceRequest, elevenRequest, elevenSubscription, elevenConfigured, requireElevenVoiceSlot } from "@/lib/server/elevenlabs";
import { elevenAssetId } from "@/lib/server/elevenlabs-id";
import { budgetedElevenRequest } from "@/lib/server/elevenlabs-budget";
import { readElevenVoiceState, writeElevenVoiceState, previewCandidates, storeVoiceSample } from "@/lib/server/elevenlabs-voices";
import { downloadMediaBounded, uploadMedia, deleteMedia } from "@/lib/server/video-storage";
import { ElevenLabsError } from "@/lib/elevenlabs";
import { boundedJson, elevenError, elevenOwner } from "../shared";

export const runtime = "nodejs";
export const maxDuration = 300;
const table = "comfyTR_user_voices";

export async function POST(request: Request) {
  try {
    const { user } = await elevenOwner(request, true);
    if (!elevenConfigured()) throw new ElevenLabsError("Add ELEVENLABS_API_KEY to the server environment before creating voices.", 503);
    const db = adminClient();
    if (request.headers.get("content-type")?.startsWith("multipart/form-data")) {
      if (Number(request.headers.get("content-length") ?? 0) > 4.2 * 1024 * 1024) throw new ElevenLabsError("Choose a recording up to 4 MB.", 413);
      const form = await request.formData(), file = form.get("file"), name = String(form.get("name") ?? "").trim();
      if (!(file instanceof File) || file.size <= 0 || file.size > 4 * 1024 * 1024 || !name || name.length > 80 || form.get("consent") !== "true")
        throw new ElevenLabsError("Provide a name, a recording up to 4 MB, and confirm permission to clone this voice.");
      const bytes = Buffer.from(await file.arrayBuffer());
      const id = elevenAssetId(user.id, ["clone", createHash("sha256").update(bytes).digest("hex")]);
      const { data: existing, error: read } = await db.from(table).select("*").eq("id", id).eq("owner_id", user.id).maybeSingle();
      if (read) throw read;
      if (existing) {
        if (existing.status === "ready") return Response.json({ voice: existing, reused: true });
        throw new ElevenLabsError("This clone request already exists. Check ElevenLabs for its result before creating another.", 409);
      }
      const subscription = await elevenSubscription();
      if (!subscription.instantCloning) throw new ElevenLabsError("Your current ElevenLabs plan or key does not permit instant voice cloning.", 403);
      // Validate/decode before the provider mutation. Keep this reusable sample even if cloning needs verification.
      const samplePath = await storeVoiceSample(id, bytes);
      const { error: reserve } = await db.from(table).insert({ id, owner_id: user.id, name, voice_description: "Instant voice clone from a permitted reference recording.", sample_text: "Voice reference recording.", language: "English", seed: 0,
        status: "running", storage_path: samplePath, runpod_job_id: writeElevenVoiceState({ version: 1, saving: true, candidates: [{ id: "source", path: samplePath }] }) });
      if (reserve?.code === "23505") throw new ElevenLabsError("This voice clone is already being created.", 409);
      if (reserve) throw reserve;
      const provider = new FormData(); provider.set("name", name); provider.set("description", "Created in ClipWeave with permission.");
      provider.append("files", new Blob([bytes], { type: file.type || "audio/wav" }), file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 100) || "reference.wav");
      try {
        const result = await (await elevenRequest("/v1/voices/add", provider, 120000)).json();
        if (!result.voice_id) throw new ElevenLabsError("ElevenLabs did not return a voice ID. Check your voice library before retrying.", 503);
        const { data: voice, error } = await db.from(table).update({ runpod_job_id: writeElevenVoiceState({ version: 1, voiceId: result.voice_id, owned: true }),
          elevenlabs_voice_id: result.voice_id, elevenlabs_preview_storage_path: samplePath,
          elevenlabs_sync_status: result.requires_verification ? "failed" : "ready", elevenlabs_synced_at: new Date().toISOString(),
          status: result.requires_verification ? "failed" : "ready", completed_at: new Date().toISOString(), error_message: result.requires_verification ? "Complete voice verification in ElevenLabs before using this clone." : null }).eq("id", id).eq("owner_id", user.id).select("*").single();
        if (error) throw error;
        return Response.json({ voice });
      } catch (error) {
        if (error instanceof ElevenLabsError && (error.status < 500 || error.confirmedRejection)) {
          await db.from(table).delete().eq("id", id).eq("owner_id", user.id);
          await deleteMedia([samplePath]).catch(() => {});
        } else await db.from(table).update({ status: "failed", error_message: error instanceof ElevenLabsError ? error.message : "The provider result is unconfirmed. Check ElevenLabs before retrying." }).eq("id", id).eq("owner_id", user.id);
        throw error;
      }
    }
    let body = await boundedJson(request);
    let platformVoiceId: string | undefined;
    if (body.action === "platform-design") {
      const { id } = saveVoiceRequest.parse({ action: "save", id: body.platformVoiceId, candidate: 0 });
      if (body.confirmed !== true) throw new ElevenLabsError("Confirm the preview-generation charge first.");
      const { data: source, error } = await db.from("comfyTR_platform_voices").select("id,name,voice_description,sample_text").eq("id", id).eq("status", "ready").maybeSingle();
      if (error) throw error;
      if (!source) throw new ElevenLabsError("Platform voice not found.", 404);
      if ((await publicNarrationVoices()).some(voice => voice.platformVoiceId === source.id))
        throw new ElevenLabsError("This platform voice already has an ElevenLabs version. Select it in Story; another design is not needed.", 409);
      platformVoiceId = source.id;
      body = { action: "design", name: source.name, description: source.voice_description,
        text: source.sample_text?.length >= 100 ? source.sample_text.slice(0, 1000) : "Every story begins with a choice. Take a breath, trust your instincts, and let the next moment reveal itself.", confirmed: true };
    }
    if (body.action === "load") {
      const { id } = saveVoiceRequest.parse({ action: "save", id: body.id, candidate: 0 });
      const { data: voice, error } = await db.from(table).select("*").eq("id", id).eq("owner_id", user.id).maybeSingle();
      if (error) throw error;
      const state = readElevenVoiceState(voice?.runpod_job_id);
      if (!voice || !state?.candidates?.length) throw new ElevenLabsError("No saved previews are available for this request. Check ElevenLabs if its result is unconfirmed.", 409);
      return Response.json({ voice, candidates: await previewCandidates(state) }, { headers: { "Cache-Control": "private, no-store" } });
    }
    if (body.action === "save") {
      const input = saveVoiceRequest.parse(body);
      const { data: voice, error } = await db.from(table).select("*").eq("id", input.id).eq("owner_id", user.id).maybeSingle();
      if (error) throw error;
      if (!voice) throw new ElevenLabsError("Voice design not found.", 404);
      const state = readElevenVoiceState(voice.runpod_job_id);
      if (!state) throw new ElevenLabsError("This is not an ElevenLabs voice design.");
      if (voice.status === "ready" && state.voiceId) return Response.json({ voice, reused: true });
      const candidate = state.candidates?.[state.voiceId ? state.selected ?? 0 : input.candidate];
      if (!candidate) throw new ElevenLabsError("Choose a saved preview.");
      if (state.saving && !state.voiceId) throw new ElevenLabsError("Voice creation is already pending or unconfirmed. Check ElevenLabs before trying again.", 409);
      let updated = state;
      if (!state.voiceId) {
        await requireElevenVoiceSlot();
        const { data: claim, error: claiming } = await db.from(table).update({ status: "running", runpod_job_id: writeElevenVoiceState({ ...state, saving: true }) }).eq("id", voice.id).eq("owner_id", user.id).eq("runpod_job_id", voice.runpod_job_id).select("id").maybeSingle();
        if (claiming) throw claiming;
        if (!claim) throw new ElevenLabsError("This voice is already being saved.", 409);
        try {
          const result = await (await elevenRequest("/v1/text-to-voice", { voice_name: voice.name, voice_description: voice.voice_description, generated_voice_id: candidate.id }, 45000)).json();
          if (!result.voice_id) throw new ElevenLabsError("ElevenLabs did not confirm a saved voice ID.", 503);
          updated = { ...state, saving: true, voiceId: result.voice_id, owned: true, selected: input.candidate };
          const { error: binding } = await db.from(table).update({ runpod_job_id: writeElevenVoiceState(updated) }).eq("id", voice.id).eq("owner_id", user.id);
          if (binding) throw binding;
        } catch (error) {
          if (error instanceof ElevenLabsError && (error.status < 500 || error.confirmedRejection)) await db.from(table).update({ status: "queued", runpod_job_id: voice.runpod_job_id, error_message: error.message }).eq("id", voice.id).eq("owner_id", user.id);
          throw error;
        }
      }
      const source = updated.candidates?.[updated.selected ?? 0] ?? candidate;
      const path = await storeVoiceSample(voice.id, await downloadMediaBounded(source.path, 4 * 1024 * 1024));
      const { data: saved, error: saving } = await db.from(table).update({ status: "ready", storage_path: path, elevenlabs_voice_id: updated.voiceId, elevenlabs_sync_status: "ready",
        elevenlabs_preview_storage_path: path, elevenlabs_synced_at: new Date().toISOString(), completed_at: new Date().toISOString(), error_message: null, runpod_job_id: writeElevenVoiceState(updated) }).eq("id", voice.id).eq("owner_id", user.id).select("*").single();
      if (saving) throw saving;
      return Response.json({ voice: saved });
    }
    const input = designRequest.parse(body);
    const id = elevenAssetId(user.id, ["design", platformVoiceId ?? null, input.description, input.text]);
    const { data: existing, error: read } = await db.from(table).select("*").eq("id", id).eq("owner_id", user.id).maybeSingle();
    if (read) throw read;
    if (existing) {
      const state = readElevenVoiceState(existing.runpod_job_id);
      if (!state?.candidates?.length) throw new ElevenLabsError("This design is still running or its result is unconfirmed. It will not be submitted twice automatically.", 409);
      return Response.json({ voice: existing, candidates: await previewCandidates(state), reused: true });
    }
    const { error: reserve } = await db.from(table).insert({ id, owner_id: user.id, name: input.name, voice_description: input.description, sample_text: input.text, language: "English", seed: 0,
      status: "running", runpod_job_id: writeElevenVoiceState({ version: 1, saving: true, operationId: id, platformVoiceId }) });
    if (reserve?.code === "23505") throw new ElevenLabsError("This voice design has already started.", 409);
    if (reserve) throw reserve;
    try {
      const result = await (await budgetedElevenRequest(id, input.text.length * 6, "/v1/text-to-voice/design?output_format=mp3_44100_128", { voice_description: input.description, text: input.text, model_id: "eleven_ttv_v3" }, 120000)).json();
      if (!Array.isArray(result.previews) || !result.previews.length) throw new ElevenLabsError("ElevenLabs returned no voice previews.", 503);
      const candidates = [];
      for (const [index, preview] of result.previews.slice(0, 3).entries()) {
        if (typeof preview.audio_base_64 !== "string" || preview.audio_base_64.length > 6 * 1024 * 1024 || typeof preview.generated_voice_id !== "string") throw new ElevenLabsError("ElevenLabs returned an invalid voice preview.", 503);
        const path = `r2:audio/user/${id}/elevenlabs-preview-${index}.mp3`;
        await uploadMedia(path, Buffer.from(preview.audio_base_64, "base64"), "audio/mpeg"); candidates.push({ id: preview.generated_voice_id, path });
      }
      const { data: voice, error } = await db.from(table).update({ status: "queued", runpod_job_id: writeElevenVoiceState({ version: 1, candidates, platformVoiceId }), error_message: null }).eq("id", id).eq("owner_id", user.id).select("*").single();
      if (error) throw error;
      return Response.json({ voice, candidates: await previewCandidates(readElevenVoiceState(voice.runpod_job_id)) });
    } catch (error) {
      if (error instanceof ElevenLabsError && (error.status < 500 || error.confirmedRejection))
        await db.from(table).delete().eq("id", id).eq("owner_id", user.id);
      else await db.from(table).update({ status: "failed", error_message: error instanceof ElevenLabsError ? error.message : "Voice design did not finish. Check ElevenLabs before retrying." }).eq("id", id).eq("owner_id", user.id);
      throw error;
    }
  } catch (error) { return elevenError(error); }
}
