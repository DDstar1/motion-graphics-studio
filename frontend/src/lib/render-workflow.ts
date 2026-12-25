import { referenceHandle, referenceMentionError } from "./reference-mentions.ts";
import { referenceBindingError } from "./reference-linking.ts";
import { dialogueMismatch } from "./clip-dialogue.ts";
import { spokenLines } from "./clip-dialogue.ts";
import { dialogueSpeakerIds, withDialogueSpeakers } from "./dialogue-speakers.ts";
import { narrationGenerationError, effectiveNarrator, narratorPath } from "./narration.ts";
import { clipVoiceMode } from "./voice-mode.ts";
import { narrationAudioError, withoutNarratorLines } from "./narration-workflow.ts";
import type { Clip, Project, ReferenceImage, RenderProfile } from "./studio-model.ts";
import { chainMembers } from "./studio-model.ts";
import { REALISM_DIRECTION } from "./visual-directions.ts";
import { effectiveMotionAdapter, realismPrompt, renderLoras, samplingSettings, normalizeSamplingWorkflow, type SamplingPreset } from "./render-sampling.ts";

type ApiNode = { class_type: string; inputs: Record<string, unknown> };
export type RenderPayload = {
  workflow: Record<string, ApiNode>;
  images: { name: string; image?: string; path?: string }[];
  audios: { name: string; path: string }[];
};
const MODELS = {
  standard: "minimax_h3_ref2va_pruned_int8_convrot.safetensors",
  enhanced: "minimax_h3_ref2va_pruned_bf16.safetensors",
} as const;
export function modelForRenderProfile(profile: RenderProfile = "standard") {
  return MODELS[profile];
}

export function clipRenderDuration(kind: Project["kind"], plannedSeconds: number) {
  return kind === "narration" ? plannedSeconds : 11;
}

const TEXT_ENCODER = "qwen3vl_32b_minimax_h3_int8_convrot.safetensors";
const VIDEO_VAE = "minimax_h3_video_vae_int8_convrot.safetensors";
const AUDIO_VAE = "minimax_h3_audio_vae_fp32.safetensors";
// Sampling steps. The render route rejects workflows with any other value.
export const RENDER_STEPS = samplingSettings().steps;

// Open pages from the previous deployment still submit 22 steps. Upgrade only
// that known setting; all other values must still pass server validation.
export function normalizeRenderSteps(workflow: Record<string, unknown>, preset?: SamplingPreset) {
  normalizeSamplingWorkflow(workflow, preset);
}

export function dimensions(ratio: Project["ratio"], quality: Clip["quality"] = "standard"): [number, number] {
  // Multiples of 32. Check GPU memory on Vast before raising these; see
  // docs/VAST_OPERATIONS.md.
  const [long, short, square] = quality === "high"
    ? [1280, 704, 960] // ~0.9 MP (720p-compatible, both dimensions divisible by 32)
    : quality === "standard"
      ? [1152, 640, 864] // ~0.7 MP
      : [832, 480, 640]; // ~0.4 MP
  if (ratio === "1:1") return [square, square];
  return ratio === "9:16" ? [short, long] : [long, short];
}
function seed(id: string) {
  let value = 2166136261;
  for (const char of id)
    value = Math.imul(value ^ char.charCodeAt(0), 16777619);
  return Math.abs(value) % 9_007_199_254_740_991;
}
function extension(reference: ReferenceImage) {
  try {
    const ext = new URL(reference.url).pathname.split(".").pop()?.toLowerCase();
    if (ext && ["jpg", "jpeg", "png", "webp"].includes(ext)) return ext;
  } catch {}
  return "png";
}
async function asDataUrl(url: string) {
  const response = await fetch(url);
  if (!response.ok)
    throw new Error("A reference image could not be downloaded.");
  const blob = await response.blob();
  // The server assembles full-story clips too, and has no FileReader.
  if (typeof FileReader === "undefined") {
    const bytes = Buffer.from(await blob.arrayBuffer()).toString("base64");
    return `data:${blob.type || "application/octet-stream"};base64,${bytes}`;
  }
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () =>
      reject(new Error("A reference image could not be prepared."));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(blob);
  });
}
function audioExtension(reference: ReferenceImage) {
  const source = reference.voiceStoragePath ?? "";
  const extension = source.split(/[?#]/)[0].split(".").pop()?.toLowerCase();
  return extension && ["wav", "mp3", "m4a", "ogg", "flac"].includes(extension)
    ? extension
    : "wav";
}

export function includesSpokenDialogue(prompt: string) {
  // Compiled H3 prompts wrap every spoken line in a <d> tag. Its surrounding
  // wording varies ("delivers", "responds"), so the tag itself is the signal,
  // and it outranks a phrase such as "Grant does not speak, no dialogue".
  if (/<(?:d|n)(?:\s[^>]*)?>/i.test(prompt)) return true;
  const normalized = prompt.toLowerCase();
  // An explicit silent-scene direction must win over incidental sound cues.
  if (/\b(?:no|without)\s+(?:spoken\s+)?dialogue\b|\bno one speaks\b/.test(normalized))
    return false;
  return /["“”]|\b(?:says|asks|replies|whispers|shouts|answers|murmurs|speaks)\b/.test(prompt);
}

/** Why an earlier clip in the same scene stops this one from rendering. Its
 * video is the motion context, so it must exist and match its current prompt. */
export function earlierClipBlock(clips: Clip[], index: number): string | null {
  for (let position = chainMembers(clips, index).start; position < index; position += 1) {
    const clip = clips[position];
    if (!clip.videoUrl && !clip.videoStoragePath && clip.status !== "validated")
      return `Generate Clip ${position + 1} first. This clip continues from it.`;
    if (clip.status !== "validated" || clip.continuityStale)
      return `Clip ${position + 1} changed after its video was made. Make a new version of Clip ${position + 1} first, because this clip continues from it.`;
  }
  return null;
}

export async function assembleH3Workflow(
  project: Project,
  target: Clip,
  library: ReferenceImage[],
): Promise<RenderPayload> {
  const targetIndex = project.clips.findIndex((clip) => clip.id === target.id);
  if (targetIndex < 0)
    throw new Error("The selected clip is not in this project.");
  const referenceError = referenceMentionError(target.pendingDescription ?? target.description, library, project.referenceIds);
  if (referenceError) throw new Error(referenceError);
  const bindingError = referenceBindingError(target.pendingDescription ?? target.description, library, project.referenceIds, target.referenceIds);
  if (bindingError) throw new Error(bindingError);
  if (target.suggestedReferences?.length)
    throw new Error("Add or remove the suggested reference images before generating.");
  if (target.continuityStale)
    throw new Error("Recompile this clip's prompt before generating.");
  // Only this clip's own chain is sent. Including an earlier chain would hand
  // the model the previous scene's final frames as motion context, which is
  // what makes one scene morph into the next instead of cutting to it.
  const { start: chainStart } = chainMembers(project.clips, targetIndex);
  const sequence = project.clips.slice(chainStart, targetIndex + 1);
  for (const clip of sequence) {
    const mismatch = dialogueMismatch(clip.description, clip.technicalPrompt ?? "");
    if (mismatch) throw new Error(mismatch);
  }
  const quality = target.quality ?? "standard";
  const renderProfile = target.renderProfile ?? "standard";
  if (sequence.some((clip) => (clip.quality ?? "standard") !== quality))
    throw new Error("Continued clips must use one quality setting. Regenerate this chain from its first clip to change it.");
  if (sequence.some((clip) => (clip.renderProfile ?? "standard") !== renderProfile))
    throw new Error("Continued clips must use one motion fidelity setting. Regenerate this chain from its first clip to change it.");
  if (sequence.some((clip) => !clip.technicalPrompt?.trim()))
    throw new Error(
      "Compile every clip through the current clip before rendering.",
    );
  const earlier = earlierClipBlock(project.clips, targetIndex);
  if (earlier) throw new Error(earlier);
  // Every speaker's reference rides along, even on clips planned before this
  // rule: it carries their voice. Appending keeps <Picture N> labels intact.
  const speakers = target.referenceIds.length
    ? dialogueSpeakerIds(target.technicalPrompt ?? "", library.filter((reference) => reference.category === "Character"),
      project.referenceIds, target.referenceIds)
    : [];
  const references = withDialogueSpeakers(target.referenceIds, speakers).map((id) => {
    const reference = library.find((item) => item.id === id);
    if (!reference)
      throw new Error("One of this clip’s references is unavailable.");
    return reference;
  });
  const images = await Promise.all(
    references.map(async (reference, index) => {
      const name = `clipweave-ref-${index + 1}.${extension(reference)}`;
      // The browser sends only this owned R2 path. The render route downloads
      // and encodes it server-side, keeping the request below Vercel's body limit.
      if (reference.storagePath) return { name, path: reference.storagePath };
      return { name, image: await asDataUrl(reference.url) };
    }),
  );
  // MiniMax accepts no more than three standalone audio references. A voice
  // reference is attached to the character image in the library, so only
  // characters actually used by this clip can influence its spoken lines.
  // Supplying character voice samples gives H3 material to imitate even when
  // the scene is silent. Attach them only when the compiled prompt requests
  // actual spoken dialogue.
  const voiceMode = clipVoiceMode(project, target);
  const isNarration = voiceMode === "narration" || voiceMode === "mixed";
  const narrator = isNarration ? effectiveNarrator(project, target) : undefined;
  // ElevenLabs narration is laid over after rendering, so H3 never gets a narrator sample.
  const elevenNarration = narrator?.engine === "elevenlabs";
  const narratorAudio = elevenNarration ? undefined : narratorPath(narrator);
  const narrationError = narrationGenerationError(isNarration ? "narration" : project.kind, target);
  if (narrationError) throw new Error(narrationError);
  const audioError = narrationAudioError(project, target);
  if (audioError) throw new Error(audioError);
  if (narratorAudio && !images.length) throw new Error("Add a visual reference image for this clip to use a narrator voice sample. It can be a location or object; no character image is needed.");
  const voiceReferences: ReferenceImage[] = isNarration
    ? narratorAudio ? [{ id: "narrator", name: "Off-screen narrator", description: "", url: "", category: "Character", voiceStoragePath: narratorAudio }] : []
    : includesSpokenDialogue(target.technicalPrompt ?? "")
    ? references
      .filter((reference) => reference.category === "Character" && reference.voiceStoragePath)
      // Speakers first: only three voices fit, and listeners need none.
      .sort((a, b) => Number(!speakers.includes(a.id)) - Number(!speakers.includes(b.id)))
      .slice(0, 3)
    : [];
  const audios = await Promise.all(
    voiceReferences.map(async (reference, index) => ({
      name: `clipweave-voice-${index + 1}.${audioExtension(reference)}`,
      path: reference.voiceStoragePath!,
    })),
  );
  const [width, height] = dimensions(project.ratio, quality);
  const workflow: Record<string, ApiNode> = {
    "3": {
      class_type: "UNETLoader",
      inputs: { unet_name: modelForRenderProfile(renderProfile), weight_dtype: "default" },
    },
    "4": {
      class_type: "CLIPLoader",
      inputs: { clip_name: TEXT_ENCODER, type: "minimax", device: "default" },
    },
    "5": { class_type: "VAELoader", inputs: { vae_name: VIDEO_VAE } },
    "6": { class_type: "VAELoader", inputs: { vae_name: AUDIO_VAE } },
  };
  const sampling = samplingSettings(project.samplingPreset);
  if ("shiftVideo" in sampling) workflow["7"] = {
    class_type: "MiniMaxH3SigmaShift",
    inputs: { model: ["3", 0], shift_video: sampling.shiftVideo, shift_audio: sampling.shiftAudio },
  };
  const promptInputs: Record<string, unknown> = {};
  sequence.forEach((clip, index) => {
    const id = String(100 + index);
    const isTarget = index === sequence.length - 1;
    const silentNarration = isTarget && isNarration && elevenNarration && voiceMode === "narration";
    const voiceGuidance = silentNarration
      ? "\n\nNarration direction: No narrator or voiceover is heard in this video; the narration is added afterwards. Keep the ambient sound and music. Nobody on screen speaks, and visible characters do not lip-sync."
      : isTarget && isNarration
      ? `\n\nNarration direction: One off-screen narrator performs only the exact words in the dialogue tags. Visible characters do not speak or lip-sync.${narratorAudio ? " <Audio 1> is the off-screen narrator's voice reference, independent of all Picture references. Preserve that vocal identity." : " Use a natural, clear narrator voice."}`
      : isTarget && voiceReferences.length
      ? `\n\nvoice_references:\n${voiceReferences.map((reference, voiceIndex) =>
          `<Audio ${voiceIndex + 1}> is the voice reference for @${referenceHandle(reference)}. Use it only when @${referenceHandle(reference)} speaks; preserve the character's vocal identity while performing the written dialogue.`
        ).join("\n")}`
      : "";
    workflow[id] = {
      class_type: "PrimitiveStringMultiline",
      inputs: { value: `${realismPrompt((silentNarration ? withoutNarratorLines(clip.technicalPrompt!) : clip.technicalPrompt!).trim(), project.style === REALISM_DIRECTION)}${voiceGuidance}` },
    };
    promptInputs[`prompt_${index + 1}`] = [id, 0];
  });
  workflow["17"] = {
    class_type: "MiniMaxH3PromptPackBridge",
    inputs: promptInputs,
  };
  const refInputs: Record<string, unknown> = {};
  images.forEach((image, index) => {
    const id = String(300 + index);
    workflow[id] = { class_type: "LoadImage", inputs: { image: image.name } };
    refInputs[`ref_${index + 1}`] = [id, 0];
  });
  if (images.length)
    workflow["21"] = {
      class_type: "MiniMaxH3ReferencePackBridge",
      inputs: refInputs,
    };
  audios.forEach((audio, index) => {
    const id = String(400 + index);
    workflow[id] = { class_type: "LoadAudio", inputs: { audio: audio.name } };
  });
  workflow["1"] = {
    class_type: "MiniMaxH3Extender",
    inputs: {
      model: ["shiftVideo" in sampling ? "7" : "3", 0],
      clip: ["4", 0],
      vae: ["5", 0],
      audio_vae: ["6", 0],
      prompt_pack: ["17", 0],
      ...(images.length ? { ref_pack: ["21", 0] } : {}),
      ...Object.fromEntries(audios.map((_, index) => [`ref_audio_${index + 1}`, [String(400 + index), 0]])),
      run_mode: "clip_by_clip",
      width,
      height,
      ref_image_size: "match",
      // Native res_multistep/beta sampler pair.
      steps: sampling.steps,
      sampler_name: sampling.sampler,
      scheduler: sampling.scheduler,
      denoise: 1,
      context_length: "22",
      audio_context_length: 0,
      resolution_mode: "manual",
      megapixels: quality === "high" ? 0.9 : quality === "standard" ? 0.7 : 0.4,
      clips_json: JSON.stringify({
        version: 1,
        clips: sequence.map((clip, index) => ({
          id: clip.id,
          name: clip.title,
          prompt: String(workflow[String(100 + index)].inputs.value),
          // A new version needs a new seed, or an unchanged prompt would be paid
          // for twice and return the same video. Earlier clips are read from the
          // motion cache, so their seed is never used.
          seed: seed(clip.id === target.id && (clip.revision ?? 1) > 1 ? `${clip.id}:${clip.revision}` : clip.id),
          seed_mode: "fixed",
          // Only the target is rendered. Earlier clips reuse their existing motion cache.
          duration: clip.id === target.id ? clipRenderDuration(project.kind, clip.duration) : clip.duration,
          loras: renderLoras(project.samplingPreset, effectiveMotionAdapter(project), project.style === REALISM_DIRECTION),
          // The target is the last entry of the chain-scoped sequence, so this
          // must compare against the sequence, not the project-wide index.
          validated: index < sequence.length - 1,
          color_adjustment: { saturation: 100, contrast: 100, brightness: 100 },
        })),
      }),
      refs_json: JSON.stringify({ version: 2, refs: Array(9).fill(null) }),
      generation_mode: "ref2va",
    },
  };
  workflow["2"] = {
    class_type: "MiniMaxH3MotionContextDiskFinalDecode",
    inputs: {
      cache: ["1", 0],
      vae: ["5", 0],
      audio_vae: ["6", 0],
      fps: 24,
      filename_prefix: `clipweave-${target.id}`,
      output_directory: "",
      codec: "H.264",
      crf: 17,
      preset: "fast",
      audio_bitrate: "192k",
      // Required BOOLEAN on the node; API format does not apply widget defaults.
      autoplay: true,
    },
  };
  return { workflow, images, audios };
}
