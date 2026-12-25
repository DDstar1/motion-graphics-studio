import { authenticatedClient } from "@/lib/server/render-auth";
import { narrationCatalogue } from "@/lib/server/narration-catalog";

export async function GET(request: Request) {
  try {
    const { user } = await authenticatedClient(request);
    const catalog = await narrationCatalogue(user.id);
    return Response.json(catalog, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load voices.";
    const status = message === "AUTH_REQUIRED" ? 401 : 503;
    return Response.json({ error: status === 401 ? "Sign in to continue." : message, voices: [] }, { status });
  }
}
