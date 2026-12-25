import { requestOrigin } from "@/lib/request-origin";
import { z } from "zod";
import { authenticatedClient } from "@/lib/server/render-auth";
import { describeSavedReference } from "@/lib/server/reference-description";

export const runtime = "nodejs";
export const maxDuration = 40;
const input = z.object({ referenceId: z.uuid() }).strict();

export async function POST(request: Request) {
  if (request.headers.get("origin") !== requestOrigin(request))
    return Response.json({ error: "Same-origin requests required." }, { status: 403 });
  try {
    const { client, user } = await authenticatedClient(request);
    const { referenceId } = input.parse(await request.json());
    const description = await describeSavedReference(client, user.id, referenceId);
    return Response.json({ description }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message === "AUTH_REQUIRED") return Response.json({ error: "Sign in to describe a reference." }, { status: 401 });
    if (message === "REFERENCE_NOT_FOUND") return Response.json({ error: "Reference not found." }, { status: 404 });
    return Response.json({ error: "Your image is saved, but its automatic description could not finish." }, { status: error instanceof z.ZodError ? 400 : 503 });
  }
}
