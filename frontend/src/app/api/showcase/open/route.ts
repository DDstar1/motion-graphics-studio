import { requestOrigin } from "@/lib/request-origin";
import { z } from "zod";
import { authenticatedClient } from "@/lib/server/render-auth";
import { ensureShowcaseProject, isShowcaseExampleKey } from "@/lib/server/showcase/examples";

export const runtime = "nodejs";

const schema = z.object({ slug: z.string().min(1).max(64) });

export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") !== requestOrigin(request))
      return Response.json({ error: "Invalid request origin." }, { status: 403 });
    const { user } = await authenticatedClient(request);
    const { slug } = schema.parse(await request.json());
    if (!isShowcaseExampleKey(slug)) return Response.json({ error: "Example not found." }, { status: 404 });
    const projectId = await ensureShowcaseProject(user.id, slug);
    return Response.json({ projectId });
  } catch (error) {
    const auth = error instanceof Error && error.message === "AUTH_REQUIRED";
    console.error("Showcase project setup failed", error instanceof Error ? error.message : "Unknown error");
    return Response.json({ error: auth ? "Sign in to open this example." : "This example could not be opened. Try again." }, { status: auth ? 401 : 400 });
  }
}
