export type ProjectIntentKind = "motion_graphics" | "scene" | "idea" | "narration" | "unclear";
export type ProjectIntent = { kind: ProjectIntentKind; clarifyingQuestion: string };
export type ProjectIntentCompletion = (prompt: string) => Promise<unknown>;

export async function classifyProjectIntentWith(prompt: string, completion: ProjectIntentCompletion) {
  const clean = prompt.trim();
  if (!clean || clean.length > 52_000) throw new Error("Add a brief of up to 50,000 characters.");
  const raw = await completion(clean);
  if (typeof raw !== "object" || raw === null || !("kind" in raw) || !("clarifyingQuestion" in raw))
    throw new Error("The project format could not be determined. Please try again.");
  const value = raw as { kind: unknown; clarifyingQuestion: unknown };
  if (!(["motion_graphics", "scene", "idea", "narration", "unclear"] as unknown[]).includes(value.kind)
      || typeof value.clarifyingQuestion !== "string" || value.clarifyingQuestion.length > 300)
    throw new Error("The project format could not be determined. Please try again.");
  const result = value as ProjectIntent;
  if (result.kind === "unclear" && !result.clarifyingQuestion.trim())
    return { ...result, clarifyingQuestion: "Would you like designed motion graphics or generated video footage?" };
  return result;
}
