import { authenticatedClient } from "@/lib/server/render-auth";
import { narrationCatalogue } from "@/lib/server/narration-catalog";
import { elevenError } from "@/app/api/elevenlabs/shared";
export const runtime = "nodejs";
export async function GET(request: Request) {
  try {
    const { user } = await authenticatedClient(request);
    return Response.json(await narrationCatalogue(user.id), { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return elevenError(error); }
}
