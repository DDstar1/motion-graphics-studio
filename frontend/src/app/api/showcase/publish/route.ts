import { requestOrigin } from "@/lib/request-origin";
import { z } from "zod";
import { authenticatedClient } from "@/lib/server/render-auth";
import { isPlatformAdmin } from "@/lib/server/billing-access";
import { adminClient } from "@/lib/server/admin";

export const runtime = "nodejs";
const schema = z.object({ projectId: z.uuid() });

export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") !== requestOrigin(request))
      return Response.json({ error: "Invalid request origin." }, { status: 403 });
    const { user } = await authenticatedClient(request);
    if (!isPlatformAdmin(user)) return Response.json({ error: "Project not found." }, { status: 404 });
    const { projectId } = schema.parse(await request.json());
    const admin = adminClient();
    const result = await admin.from("comfyTR_projects")
      .update({ is_example: true, example_template_key: projectId, example_published_at: new Date().toISOString() })
      .eq("id", projectId).eq("owner_id", user.id)
      .select("id,example_template_key,example_published_at").maybeSingle();
    if (result.error) throw result.error;
    if (!result.data) return Response.json({ error: "Project not found." }, { status: 404 });
    return Response.json({ publishedAt: result.data.example_published_at });
  } catch (error) {
    const auth = error instanceof Error && error.message === "AUTH_REQUIRED";
    console.error("Example publication failed", error instanceof Error ? error.message : "Unknown error");
    return Response.json({ error: auth ? "Sign in to publish an example." : "The project could not be published." }, { status: auth ? 401 : 400 });
  }
}
