import { authenticatedClient } from "@/lib/server/render-auth";
import { adminClient } from "@/lib/server/admin";

export const runtime = "nodejs";

/** Voice choices available to signed-in creators when assigning a character. */
export async function GET(request: Request) {
  try {
    await authenticatedClient(request);
    const { data, error } = await adminClient()
      .from("comfyTR_platform_voices")
      .select("id,name,voice_description,tags")
      .eq("status", "ready")
      .order("name");
    if (error) throw error;
    return Response.json({ voices: data ?? [] }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const unauthorized = error instanceof Error && error.message === "AUTH_REQUIRED";
    return Response.json({ error: unauthorized ? "Sign in to browse platform voices." : "Platform voices are unavailable." }, { status: unauthorized ? 401 : 503 });
  }
}
