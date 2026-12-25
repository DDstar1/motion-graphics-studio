import { assembleH3Workflow } from "./render-workflow.ts";
import type { Project, ReferenceImage } from "./studio-model.ts";

const actor: ReferenceImage = {
  id: "zainab", slug: "zainab", name: "Zainab", category: "Character", description: "Yellow jacket, green shoulder bag",
  url: "https://www.weavemotion.xyz/landing/zainab-rain.jpg",
  storagePath: "/landing/zainab-rain.jpg", voiceStoragePath: "/tests/zainab.wav",
};

const scenes = [
  ["The call", "Start close on her face. She checks the road, then looks directly into the lens.",
    "Mum, the driver just called. He found your bag on the back seat, and he’s coming back here now.",
    "Listen for a clear, natural speaking voice."],
  ["The search", "Track beside her as she walks briskly along the pavement, scanning the passing yellow tricycles.",
    "He said to look for a blue ribbon on the mirror. Do you know how many yellow tricycles just passed me?",
    "Check the accent and lip movement as she walks."],
  ["The signal", "In medium close-up she spots a blue ribbon, raises her hand and calls out with sudden urgency.",
    "Oga, over here! Yes, the lady in the yellow jacket. Please stop by the gate. I can see you now.",
    "Listen for distortion when she raises her voice."],
  ["The good news", "Return to the opening close-up. She holds a second, small red handbag and smiles with relief.",
    "Mum, I’ve got it. Your keys are here, your glasses too. And yes, the groundnuts are still inside.",
    "Compare her voice and face with the opening clip."],
] as const;

const settings = [
  ["standard", "Standard", "RTX 4090", "base", 16, "Native", "Current Weavemotion settings"],
  ["quality", "More steps", "RTX 4090", "base", 20, "Native", "Does extra sampling improve the voice?"],
  ["standard-sage", "Standard + Sage", "RTX 4090", "base", 16, "SageAttention", "Compare attention at 16 steps"],
  ["omni", "FastH3 Omni", "RTX 4090", "omni", 8, "Native", "Can eight steps preserve her voice?"],
  ["omni-sage", "Omni + Sage", "RTX 4090", "omni", 8, "SageAttention", "Compare attention at eight steps"],
  ["pro-int8", "Omni on PRO", "RTX PRO 4000", "omni", 8, "Native", "Compare hardware with the same INT8 model"],
  ["pro-nvfp4", "Omni on PRO · FP4", "RTX PRO 4000", "fp4", 8, "Native", "Compare Blackwell FP4 with INT8 on PRO"],
  ["5090-nvfp4", "Omni on 5090 · FP4", "RTX 5090", "fp4", 8, "Native", "Compare both GPUs using FP4"],
] as const;

export async function voiceBenchmarks() {
  // Independent cuts keep every arm's inputs identical, even if an earlier render fails.
  const base = await Promise.all(scenes.map(async ([title, direction, line, check], index) => {
    const clip = {
      id: "lagos-rain-" + (index + 1), title, status: "draft" as const, duration: 11, image: "",
      referenceIds: [actor.id], description: '@zainab says "' + line + '"',
      technicalPrompt: [
        "Cinematic Lagos street at blue hour after rain. <Picture 1> is @zainab. Preserve her face, yellow jacket and green bag.",
        direction, "One continuous shot. Quiet traffic, no music or other voices. No subtitles.",
        "@zainab speaks in Nigerian English: <d>[English] " + line + "</d>",
      ].join(" "),
    };
    const project: Project = { id: "lagos-rain", title: "The blue ribbon", story: "", ratio: "16:9",
      style: "Cinematic", image: "", referenceIds: [actor.id], clips: [clip], updatedAt: "2026-12-24" };
    const { workflow, images, audios } = await assembleH3Workflow(project, clip, [actor]);
    const { seed, prompt } = JSON.parse(String(workflow["1"].inputs.clips_json)).clips[0];
    return { title, line, check, seed: Number(seed), prompt: String(prompt), workflow, images, audios };
  }));

  return settings.map(([id, name, gpu, model, steps, attention, purpose], i) => {
    const clips = structuredClone(base);
    for (const [j, { workflow }] of clips.entries()) {
      const sampler = workflow["1"].inputs;
      sampler.steps = steps;
      workflow["2"].inputs.filename_prefix = "tests/" + id + "/" + (j + 1);
      if (model !== "base") {
        workflow["3"].inputs.unet_name = model === "fp4"
          ? "fasth3_omniref_qad_nvfp4_comfy.safetensors"
          : "fasth3_omniref_8step_pruned_int8_convrot.safetensors";
        if (model === "fp4") workflow["4"].inputs.clip_name = "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors";
        workflow["7"] = { class_type: "MiniMaxH3SigmaShift", inputs: { model: ["3", 0], shift_video: 12, shift_audio: 3 } };
        Object.assign(sampler, { model: ["7", 0], sampler_name: "euler", scheduler: "simple" });
      }
    }
    return { id, letter: String.fromCharCode(65 + i), name, gpu, steps, attention, purpose,
      model: model === "base" ? "MiniMax H3" : "FastH3 Omni", precision: model === "fp4" ? "NVFP4" : "INT8",
      workerArgs: attention === "SageAttention" ? ["--use-sage-attention"] : [], clips };
  });
}
