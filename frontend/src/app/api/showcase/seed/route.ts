import { requestOrigin } from "@/lib/request-origin";
import { authenticatedClient } from "@/lib/server/render-auth";
import { ensureAllShowcaseProjects } from "@/lib/server/showcase/examples";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") !== requestOrigin(request))
      return Response.json({ error: "Invalid request origin." }, { status: 403 });
    const { user } = await authenticatedClient(request);
    const projectIds = await ensureAllShowcaseProjects(user.id);
    return Response.json({ projectIds });
  } catch (error) {
    const auth = error instanceof Error && error.message === "AUTH_REQUIRED";
    console.error("Showcase project setup failed", error instanceof Error ? error.message : "Unknown error");
    return Response.json({ error: auth ? "Sign in to load examples." : "Examples could not be prepared." }, { status: auth ? 401 : 400 });
  }
}
