export type MotionAdapter = "none" | "natural";
export const REALISM_PEOPLE_LORA = "h3-realism-people-t2v-i2v-r2v.safetensors";
export const NATURAL_MOTION_LORA = "Motion_Repair_V2.safetensors";
export const NATURAL_MOTION_STRENGTH = 0.5;

export type SamplingPreset = "baseline" | "ref2va-16step" | "ref2va-turbo-8step";

// Standard uses 16 no-Turbo steps. Baseline (20) and Turbo remain available
// for explicit comparison and existing projects.
export const DEFAULT_SAMPLING_PRESET: SamplingPreset = "ref2va-16step";
export const REF2VA_8STEP_LORA = "minimax_h3_ref2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors";
export const SAMPLING_PRESETS = {
  baseline: { steps: 20, sampler: "res_multistep", scheduler: "beta", loras: [] as { name: string; strength: number }[] },
  "ref2va-16step": { steps: 16, sampler: "res_multistep", scheduler: "beta", loras: [] as { name: string; strength: number }[] },
  "ref2va-turbo-8step": { steps: 8, sampler: "euler", scheduler: "simple", shiftVideo: 12, shiftAudio: 3,
    loras: [{ name: REF2VA_8STEP_LORA, strength: 1 }] },
} as const;

export function samplingSettings(preset: SamplingPreset = DEFAULT_SAMPLING_PRESET) {
  return SAMPLING_PRESETS[preset];
}

/** Narration always uses its base sampling adapter without motion repair. */
export function effectiveMotionAdapter(project: { kind?: string; motionAdapter?: MotionAdapter }): MotionAdapter {
  return project.kind === "narration" ? "none" : project.motionAdapter ?? "none";
}

export function renderLoras(preset: SamplingPreset = DEFAULT_SAMPLING_PRESET, motion: MotionAdapter = "none", realism = false) {
  return [...samplingSettings(preset).loras.map(lora => ({ ...lora })),
    ...(realism ? [{ name: REALISM_PEOPLE_LORA, strength: 1 }] : []),
    ...(motion === "natural" ? [{ name: NATURAL_MOTION_LORA, strength: NATURAL_MOTION_STRENGTH }] : [])];
}

export function assertSamplingSettings(inputs: Record<string, unknown>, preset: SamplingPreset = DEFAULT_SAMPLING_PRESET, motion: MotionAdapter = "none", realism = false) {
  const settings = samplingSettings(preset);
  const expectedLoras = renderLoras(preset, motion, realism);
  if (Number(inputs.steps) !== settings.steps || inputs.sampler_name !== settings.sampler || inputs.scheduler !== settings.scheduler)
    throw new Error("The sampling settings do not match the active preset.");
  const data = JSON.parse(String(inputs.clips_json));
  if (!Array.isArray(data.clips) || !data.clips.length) throw new Error("No clips were provided.");
  for (const clip of data.clips) {
    const loras = clip.loras ?? [];
    if (!Array.isArray(loras) || loras.length !== expectedLoras.length || loras.some((lora: { name?: unknown; strength?: unknown } | null, index: number) =>
      lora?.name !== expectedLoras[index]?.name || lora?.strength !== expectedLoras[index]?.strength) || clip.lora)
      throw new Error("The LoRA settings do not match the active preset.");
  }
}

export function normalizeSamplingWorkflow(workflow: Record<string, unknown>, preset: SamplingPreset = DEFAULT_SAMPLING_PRESET) {
  const settings = samplingSettings(preset);
  for (const value of Object.values(workflow)) {
    if (!value || typeof value !== "object") continue;
    const node = value as { class_type?: unknown; inputs?: Record<string, unknown> };
    if (node.class_type !== "MiniMaxH3Extender" || !node.inputs) continue;
    const steps = Number(node.inputs.steps);
    if (preset === "baseline") { if (steps === 22) node.inputs.steps = 20; continue; }
    if (preset === "ref2va-16step") {
      if (![20, 22].includes(steps) || node.inputs.sampler_name !== "res_multistep" || node.inputs.scheduler !== "beta" ||
          JSON.stringify(node.inputs.model) !== '["3",0]') continue;
      try {
        const pack = JSON.parse(String(node.inputs.clips_json));
        if (!Array.isArray(pack.clips) || !pack.clips.length || pack.clips.some((clip: { loras?: unknown; lora?: unknown }) =>
          clip.lora || (clip.loras !== undefined && (!Array.isArray(clip.loras) || clip.loras.length)))) continue;
        node.inputs.steps = settings.steps;
      } catch { /* Leave unknown workflows unchanged so validation rejects them. */ }
      continue;
    }
    if (![20, 22].includes(steps) || node.inputs.sampler_name !== "res_multistep" || node.inputs.scheduler !== "beta" ||
        JSON.stringify(node.inputs.model) !== '["3",0]' || workflow["7"]) continue;
    try {
      const pack = JSON.parse(String(node.inputs.clips_json));
      if (!Array.isArray(pack.clips) || !pack.clips.length || pack.clips.some((clip: { loras?: unknown; lora?: unknown }) =>
        clip.lora || (clip.loras !== undefined && (!Array.isArray(clip.loras) || clip.loras.length)))) continue;
      for (const clip of pack.clips) clip.loras = settings.loras.map(lora => ({ ...lora }));
      node.inputs.steps = settings.steps;
      node.inputs.sampler_name = settings.sampler;
      node.inputs.scheduler = settings.scheduler;
      node.inputs.clips_json = JSON.stringify(pack);
      node.inputs.model = ["7", 0];
      workflow["7"] = { class_type: "MiniMaxH3SigmaShift", inputs: { model: ["3", 0], shift_video: 12, shift_audio: 3 } };
    } catch { /* Leave unknown workflows unchanged so validation rejects them. */ }
  }
}

export function assertSamplingGraph(workflow: Record<string, unknown>, preset: SamplingPreset = DEFAULT_SAMPLING_PRESET) {
  const nodes = Object.values(workflow) as { class_type?: string; inputs?: Record<string, unknown> }[];
  const shifts = nodes.filter(node => node.class_type === "MiniMaxH3SigmaShift");
  const extender = nodes.find(node => node.class_type === "MiniMaxH3Extender");
  if (preset === "baseline" || preset === "ref2va-16step") {
    if (shifts.length) throw new Error("The baseline preset does not use a sigma-shift node.");
    return;
  }
  const shift = workflow["7"] as { class_type?: string; inputs?: Record<string, unknown> } | undefined;
  if (shifts.length !== 1 || shift?.class_type !== "MiniMaxH3SigmaShift" || shift.inputs?.shift_video !== 12 || shift.inputs?.shift_audio !== 3 ||
      JSON.stringify(shift.inputs?.model) !== '["3",0]' || JSON.stringify(extender?.inputs?.model) !== '["7",0]')
    throw new Error("The H3 sigma shifts do not match the active preset.");
}

export function realismPrompt(prompt: string, enabled: boolean) {
  if (!enabled || /\br34l1sm\b/.test(prompt)) return prompt;
  return prompt.replace(/(summary:\s*(?:\[[^\]\n]+\]\s*)?)/i, "$1r34l1sm, ");
}
