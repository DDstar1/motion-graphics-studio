import { authenticatedClient } from "@/lib/server/render-auth";
import { clipSubtitles } from "@/lib/server/subtitles";
import { z } from "zod";
export async function GET(request: Request) {
  try {
    const { user } = await authenticatedClient(request);
    const id = z.uuid().parse(new URL(request.url).searchParams.get("clipId"));
    const { state, settings } = await clipSubtitles(user.id, id);
    return Response.json(
      { state, settings },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return Response.json(
      {
        error:
          error instanceof Error && error.message === "AUTH_REQUIRED"
            ? "Sign in to view subtitles."
            : "Subtitles are not available yet.",
      },
      { status: 400 },
    );
  }
}
