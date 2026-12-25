import { requestOrigin } from "@/lib/request-origin";
import { authenticatedClient } from "@/lib/server/render-auth";
import { isPlatformAdmin } from "@/lib/server/billing-access";
import { ElevenLabsError } from "@/lib/elevenlabs";
import { z } from "zod";

export async function elevenOwner(request: Request, mutation = false) {
  if (mutation && request.headers.get("origin") !== requestOrigin(request)) throw new ElevenLabsError("Same-origin requests required.", 403);
  const auth = await authenticatedClient(request);
  if (!isPlatformAdmin(auth.user)) throw new ElevenLabsError("ElevenLabs generation is currently available to the owner account only.", 403);
  return auth;
}
export function elevenError(error: unknown) {
  const auth = error instanceof Error && error.message === "AUTH_REQUIRED";
  const invalid = error instanceof z.ZodError || error instanceof SyntaxError;
  if (!auth && !invalid && !(error instanceof ElevenLabsError)) console.error("ElevenLabs integration failed", { code: typeof error === "object" && error && "code" in error ? error.code : "unknown" });
  return Response.json({ error: auth ? "Sign in to use ElevenLabs." : error instanceof ElevenLabsError ? error.message : invalid ? "Check the required fields, text length and generation consent." : "This audio operation could not finish. Your saved assets are unchanged; do not repeatedly submit a paid request." },
    { status: auth ? 401 : error instanceof ElevenLabsError ? error.status : invalid ? 400 : 503, headers: { "Cache-Control": "private, no-store" } });
}
export async function boundedJson(request: Request) {
  const text = await request.text();
  if (text.length > 20000) throw new ElevenLabsError("This audio request is too large.", 413);
  return JSON.parse(text);
}
