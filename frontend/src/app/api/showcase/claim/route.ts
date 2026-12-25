import { requestOrigin } from "@/lib/request-origin";
import { z } from "zod";
import { authenticatedClient } from "@/lib/server/render-auth";
import { adminClient } from "@/lib/server/admin";

export const runtime = "nodejs";

const schema = z.object({ projectId: z.uuid() });

/**
 * Detaches an account-owned showcase copy when its owner starts editing it.
 * Publisher source projects have `example_published_at` set and remain in the
 * Examples collection; copies do not, so they become ordinary Projects.
 */
export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") !== requestOrigin(request))
      return Response.json({ error: "Invalid request origin." }, { status: 403 });
    const { user } = await authenticatedClient(request);
    const { projectId } = schema.parse(await request.json());
    const admin = adminClient();
    const source = await admin.from("comfyTR_projects")
      .select("id,is_example,example_published_at")
      .eq("id", projectId).eq("owner_id", user.id).maybeSingle();
    if (source.error) throw source.error;
    if (!source.data) return Response.json({ error: "Project not found." }, { status: 404 });
    if (!source.data.is_example || source.data.example_published_at)
      return Response.json({ claimed: false });
    const result = await admin.from("comfyTR_projects")
      .update({ is_example: false, example_template_key: null })
      .eq("id", projectId).eq("owner_id", user.id).eq("is_example", true)
      .is("example_published_at", null);
    if (result.error) throw result.error;
    return Response.json({ claimed: true });
  } catch (error) {
    const auth = error instanceof Error && error.message === "AUTH_REQUIRED";
    console.error("Example claim failed", error instanceof Error ? error.message : "Unknown error");
    return Response.json({ error: auth ? "Sign in to edit this example." : "This example could not be moved to your projects." }, { status: auth ? 401 : 400 });
  }
}
