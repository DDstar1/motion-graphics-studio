import { requestOrigin } from "@/lib/request-origin";
import { authenticatedUser } from "@/lib/server/render-auth";
import { classifyProjectIntent } from "@/lib/server/project-intent";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || origin !== new URL(requestOrigin(request)).origin)
    return Response.json({ error: "Same-origin requests required." }, { status: 403 });
  let user;
  try {
    user = await authenticatedUser(request);
  } catch {
    return Response.json({ error: "Sign in to create a project." }, { status: 401 });
  }
  let body: unknown;
  try {
    const raw = await request.text();
    if (Buffer.byteLength(raw) > 210_000) return Response.json({ error: "Project brief is too long." }, { status: 413 });
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Could not read the project brief." }, { status: 400 });
  }
  const prompt = typeof body === "object" && body !== null && "prompt" in body
    ? (body as { prompt?: unknown }).prompt : undefined;
  if (typeof prompt !== "string" || !prompt.trim())
    return Response.json({ error: "Add a story or creative brief." }, { status: 400 });
  try {
    return Response.json(await classifyProjectIntent(prompt, user.id));
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Project format detection failed." }, { status: 400 });
  }
}
