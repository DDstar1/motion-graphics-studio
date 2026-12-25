/**
 * Curated, version-pinned skill cards from iart-ai/motion-skills.
 * Keep these concise: the planner routes a brief to relevant craft guidance,
 * then the source model receives only the selected cards plus the Remotion
 * implementation baseline. Runtime must not fetch mutable skill text from GitHub.
 */
export const MOTION_SKILLS_REPOSITORY = "https://github.com/iart-ai/motion-skills";
export const MOTION_SKILLS_COMMIT = "eaa73411fc299ef205c89ada88f0d74f018378d1";

export const motionSkillCards = {
  "explainer-video": {
    label: "Explainer video",
    when: "Narration-led explanations, education, product walkthroughs, or a problem-to-solution story.",
    guidance: "Build the visual story around the spoken idea. Keep one central point per beat, vary pace with purposeful holds and transitions, and avoid turning the video into static slides or captions alone.",
  },
  "motion-art-direction": {
    label: "Motion art direction",
    when: "A coherent visual identity, pacing system, motion language, or broad creative direction is needed.",
    guidance: "Set a subject-specific visual hierarchy and a small consistent motion vocabulary. Use clear entrance, emphasis, transition, and hold behavior; keep decoration subordinate to the message. Honor any explicit user style request.",
  },
  "animated-infographic": {
    label: "Animated infographic",
    when: "The brief contains a process, comparison, structured set of facts, or a few concepts that benefit from a diagram.",
    guidance: "Establish hierarchy before animating. Reveal information in reading order, keep one dominant item at a time, and use labels and connectors only where they clarify a relationship. Do not force every scene into an infographic.",
  },
  "chart-animation": {
    label: "Chart animation",
    when: "Verified numerical data and chart comparisons are central to the message.",
    guidance: "Use an appropriate chart form, clear units, labels, baselines, and a readable reveal. Preserve supplied values exactly; never invent data or imply an unsupported comparison.",
  },
  "talking-head-b-roll": {
    label: "Talking head and B-roll",
    when: "A real talking-head source video exists and needs supporting B-roll, titles, or overlays.",
    guidance: "Keep the speaker's face and meaning visible, use B-roll to illustrate the spoken point, and avoid covering important facial or source-video content. Do not apply when no talking-head footage exists.",
  },
  "lower-thirds": {
    label: "Lower thirds",
    when: "People, roles, locations, or short contextual identifiers need concise on-screen labels.",
    guidance: "Keep labels brief, readable, consistently placed, and on screen long enough to read. Avoid covering faces or important action and use restrained entrances and exits.",
  },
  "repo-launch-video": {
    label: "Repository launch video",
    when: "The brief specifically promotes a software repository, developer tool, or open-source project.",
    guidance: "Show the actual product and workflow, explain the concrete developer benefit, and keep interface demonstrations accurate. Do not invent features or repository metrics.",
  },
  "javascript-animation": {
    label: "JavaScript animation",
    when: "The requested motion depends on custom procedural or geometry-heavy animation that is better expressed with deterministic code.",
    guidance: "Treat animation as a deterministic function of the current frame. Use a small number of meaningful parameters, avoid timers and randomness, and ensure the motion remains understandable at playback speed.",
  },
  "animation-principles": {
    label: "Animation principles",
    when: "The brief relies on expressive character/object movement, impacts, anticipation, follow-through, or timing polish.",
    guidance: "Use anticipation, clear action, follow-through, readable arcs, and easing that supports the action. Avoid overshoot when it harms clarity or credibility.",
  },
} as const;

export type MotionSkillId = keyof typeof motionSkillCards;
type MotionSkillGuidanceId = MotionSkillId | "remotion-video";
export const motionSkillIds = Object.keys(motionSkillCards) as [MotionSkillId, ...MotionSkillId[]];

export function motionSkillCatalogForPlanner() {
  return Object.entries(motionSkillCards).map(([id, card]) => `${id}: ${card.when}`).join("\n");
}

export function motionSkillGuidance(selected: readonly string[] = []) {
  const unique = [...new Set<MotionSkillGuidanceId>(["motion-art-direction", "remotion-video", ...selected.filter((id): id is MotionSkillId => id in motionSkillCards)])];
  const cards = unique.map(id => {
    if (id === "remotion-video") return "remotion-video (required): Build a deterministic frame-driven Remotion composition. Derive every animated value from the current frame, use the supplied timeline, keep assets local, and validate representative frames and caption legibility.";
    const card = motionSkillCards[id];
    return `${id} (${card.label}): ${card.guidance}`;
  });
  return `Selected iart-ai/motion-skills guidance (repository commit ${MOTION_SKILLS_COMMIT}):\n- ${cards.join("\n- ")}`;
}

export function motionSkillLabel(id: string) {
  return id in motionSkillCards ? motionSkillCards[id as MotionSkillId].label : id;
}
