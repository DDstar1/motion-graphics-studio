// AI Edit regenerates sections of an uploaded video with MiniMax H3 FL2VA.
// The worker extracts each section's boundary frames, runs one FL2VA clip per
// section and splices the results back with the source's original audio.

export const FL2VA_MODEL = "minimax_h3_fl2va_pruned_int8_convrot.safetensors";
export const FL2VA_8STEP_LORA = "minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors";
const TEXT_ENCODER = "qwen3vl_32b_minimax_h3_int8_convrot.safetensors";
const VIDEO_VAE = "minimax_h3_video_vae_int8_convrot.safetensors";
const AUDIO_VAE = "minimax_h3_audio_vae_fp32.safetensors";

export const AI_EDIT_MAX_SECTIONS = 10;
export const AI_EDIT_MIN_SECTION_SECONDS = 1;
export const AI_EDIT_MAX_SECTION_SECONDS = 14;
// About the pixel count of a Standard-quality clip (1152 x 640).
const TARGET_PIXELS = 1152 * 640;
const MAX_SIDE = 1152;

type ApiNode = { class_type: string; inputs: Record<string, unknown> };

/** H3 canvas for a source video: same aspect ratio, multiples of 32, ~0.7 MP. */
export function aiEditDimensions(width: number, height: number): [number, number] {
  if (!(width > 0 && height > 0)) throw new Error("The video size is unknown.");
  const scale = Math.sqrt(TARGET_PIXELS / (width * height));
  let w = width * scale, h = height * scale;
  const long = Math.max(w, h);
  if (long > MAX_SIDE) { w *= MAX_SIDE / long; h *= MAX_SIDE / long; }
  const snap = (value: number) => Math.max(256, Math.round(value / 32) * 32);
  return [snap(w), snap(h)];
}

/**
 * One FL2VA generation for the worker to fill per section. Both model inputs
 * point at the FL2VA loader: the Ref2VA input is lazy and unused in FL2VA mode,
 * and the worker then needs only the FL2VA model.
 */
export function aiEditWorkflow(width: number, height: number): Record<string, ApiNode> {
  const [w, h] = aiEditDimensions(width, height);
  return {
    "3": { class_type: "UNETLoader", inputs: { unet_name: FL2VA_MODEL, weight_dtype: "default" } },
    "4": { class_type: "CLIPLoader", inputs: { clip_name: TEXT_ENCODER, type: "minimax", device: "default" } },
    "5": { class_type: "VAELoader", inputs: { vae_name: VIDEO_VAE } },
    "6": { class_type: "VAELoader", inputs: { vae_name: AUDIO_VAE } },
    // The same turbo sampling as eight-step Ref2VA renders.
    "7": { class_type: "MiniMaxH3SigmaShift", inputs: { model: ["3", 0], shift_video: 12, shift_audio: 3 } },
    "1": {
      class_type: "MiniMaxH3Extender",
      inputs: {
        model: ["7", 0], fl2va_model: ["7", 0], clip: ["4", 0], vae: ["5", 0], audio_vae: ["6", 0],
        run_mode: "clip_by_clip", width: w, height: h, ref_image_size: "match",
        steps: 8, sampler_name: "euler", scheduler: "simple", denoise: 1,
        context_length: "22", audio_context_length: 0, resolution_mode: "manual", megapixels: 0.7,
        clips_json: JSON.stringify({ version: 1, clips: [] }),
        refs_json: JSON.stringify({ version: 2, refs: Array(9).fill(null) }),
        generation_mode: "fl2va",
      },
    },
    "2": {
      class_type: "MiniMaxH3MotionContextDiskFinalDecode",
      inputs: {
        cache: ["1", 0], vae: ["5", 0], audio_vae: ["6", 0], fps: 24,
        filename_prefix: "clipweave-aiedit", output_directory: "", codec: "H.264",
        crf: 17, preset: "fast", audio_bitrate: "192k", autoplay: true,
      },
    },
  };
}

export const AI_EDIT_LORAS = [{ name: FL2VA_8STEP_LORA, strength: 1 }];

export type AiEditSectionInput = { id: string; startFrame: number; endFrame: number; text: string; expandedPrompt: string };
export type AiEditVideoInput = { fps: number; totalFrames: number };

/** Sorted, checked sections for the worker, or an error message for the user. */
export function aiEditSections(sections: AiEditSectionInput[], video: AiEditVideoInput) {
  if (!sections.length) throw new Error("Add at least one section to edit.");
  if (sections.length > AI_EDIT_MAX_SECTIONS) throw new Error(`Edit at most ${AI_EDIT_MAX_SECTIONS} sections at a time.`);
  const fps = video.fps > 0 ? video.fps : 30;
  const sorted = [...sections].sort((a, b) => a.startFrame - b.startFrame);
  let previousEnd = 0;
  return sorted.map((section, index) => {
    const prompt = (section.expandedPrompt.trim() || section.text.trim());
    const label = `Section ${index + 1}`;
    if (!prompt) throw new Error(`${label} needs a description of the change.`);
    if (!Number.isInteger(section.startFrame) || !Number.isInteger(section.endFrame) ||
        section.startFrame < 0 || section.endFrame > video.totalFrames || section.endFrame <= section.startFrame)
      throw new Error(`${label} is outside the video.`);
    const seconds = (section.endFrame - section.startFrame) / fps;
    if (seconds < AI_EDIT_MIN_SECTION_SECONDS) throw new Error(`${label} is shorter than ${AI_EDIT_MIN_SECTION_SECONDS} second.`);
    if (seconds > AI_EDIT_MAX_SECTION_SECONDS) throw new Error(`${label} is longer than ${AI_EDIT_MAX_SECTION_SECONDS} seconds.`);
    if (section.startFrame < previousEnd) throw new Error(`${label} overlaps the section before it.`);
    previousEnd = section.endFrame;
    return { id: section.id, start_frame: section.startFrame, end_frame: section.endFrame, prompt, seed: sectionSeed(section.id) };
  });
}

export function sectionSeed(id: string) {
  let value = 2166136261;
  for (const char of id) value = Math.imul(value ^ char.charCodeAt(0), 16777619);
  return Math.abs(value) % 9_007_199_254_740_991;
}
