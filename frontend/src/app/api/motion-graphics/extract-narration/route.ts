import "server-only";
import { z } from "zod";
import { NO_NARRATION } from "@/lib/narration-workflow";
import { extractNarrationPrompt } from "@/lib/server/narration-extraction";
import { authenticatedUser } from "@/lib/server/render-auth";
import { apiError, checkOrigin } from "../shared";

export const runtime = "nodejs";
export const maxDuration = 240;
const schema = z.object({ brief: z.string().trim().min(1).max(50_000) }).strict();

export async function POST(request: Request) {
  try {
    checkOrigin(request);
    const input = schema.parse(await request.json());
    const user = await authenticatedUser(request);
    const narration = await extractNarrationPrompt(input.brief, {
      distinctId: user.id,
      sessionId: "motion-graphics-brief-extraction",
      traceId: crypto.randomUUID(),
    });
    return Response.json({ narration: narration.text }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof Error && (error.message === NO_NARRATION || error.message.startsWith("The spoken narration is unclear.")))
      return Response.json({ narration: "" }, { headers: { "Cache-Control": "private, no-store" } });
    return apiError(error);
  }
}
