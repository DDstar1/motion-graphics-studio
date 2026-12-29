export type MotionRenderOptions = { backgroundAudioEnabled: boolean; animateScenes: boolean };

export function readMotionRenderOptions(plan: unknown): MotionRenderOptions | null {
  if (!plan || typeof plan !== "object" || !("renderOptions" in plan)) return null;
  const options = plan.renderOptions;
  if (!options || typeof options !== "object" || !("backgroundAudioEnabled" in options) || !("animateScenes" in options)
      || typeof options.backgroundAudioEnabled !== "boolean" || typeof options.animateScenes !== "boolean") return null;
  return { backgroundAudioEnabled: options.backgroundAudioEnabled, animateScenes: options.animateScenes };
}

export function motionRenderOptionsChanged(plan: unknown, requested: MotionRenderOptions): boolean {
  const approved = readMotionRenderOptions(plan);
  return Boolean(approved && (approved.backgroundAudioEnabled !== requested.backgroundAudioEnabled || approved.animateScenes !== requested.animateScenes));
}

/** The director cannot enable generated background clips when the creator turned them off. */
export function approveMotionPlan<T extends { scenes: Array<{ animate?: boolean; animationPrompt?: string | null }> }>(plan: T, options: MotionRenderOptions) {
  return { ...plan, renderOptions: { ...options }, scenes: options.animateScenes ? plan.scenes
    : plan.scenes.map(scene => ({ ...scene, animate: false, animationPrompt: null })) };
}
