import "server-only";
import { projectImages } from "./references/storage";
import { z } from "zod";
import { adminClient } from "@/lib/server/admin";
import { authenticatedClient } from "@/lib/server/render-auth";
import { requestOrigin } from "@/lib/request-origin";

export function checkOrigin(request: Request) {
  if (request.headers.get("origin") !== requestOrigin(request)) throw new Error("ORIGIN_INVALID");
}
export const projectInput = z.object({ projectId: z.uuid() });
export async function authorizedProject(request: Request, projectId: string, allowRemoval = false) {
  const { user } = await authenticatedClient(request);
  const db = adminClient();
  const { data: project, error } = await db.from("comfyTR_projects")
    .select("id,owner_id,project_kind,story,title").eq("id", projectId).eq("owner_id", user.id).maybeSingle();
  if (error) throw error;
  if (!project) throw new Error("PROJECT_NOT_FOUND");
  if (project.project_kind !== "motion_graphics") throw new Error("NOT_MOTION_GRAPHICS");
  const links = await db.from("comfyTR_project_references").select("reference_image_id")
    .eq("project_id", projectId).eq("owner_id", user.id);
  if (links.error) throw links.error;
  const ids = (links.data ?? []).map(row => row.reference_image_id as string);
  const store = await projectImages(user.id, project.id);
  if (!allowRemoval && ids.length + store.items.length > 8) throw new Error("Choose up to 8 project-level reference images before rendering.");
  const images = ids.length ? await db.from("comfyTR_reference_images")
    .select("id,name,description,storage_path").eq("owner_id", user.id).in("id", ids) : { data: [], error: null };
  if (images.error) throw images.error;
  return { user, db, project, store, references: [...store.items.map(item => ({
    ...item, description: item.description ?? "", storagePath: store.imagePath(item.id),
  })), ...(images.data ?? []).map(row => ({
    id: row.id as string, name: row.name as string, description: store.briefs[row.id] ?? row.description as string,
    storagePath: row.storage_path as string,
  }))] };
}
export function apiError(error: unknown) {
  console.error("[motion-graphics]", error instanceof Error ? error.message : error);
  const message = error instanceof Error ? error.message : "Motion graphics request failed.";
  const status = message === "AUTH_REQUIRED" ? 401 : message === "PROJECT_NOT_FOUND" ? 404
    : message === "NOT_MOTION_GRAPHICS" ? 409 : message === "ORIGIN_INVALID" ? 403
    : message.startsWith("Choose up to 8 ") || error instanceof z.ZodError || error instanceof SyntaxError ? 400 : 503;
  const safe = status === 401 ? "Sign in to continue." : status === 404 ? "Project not found."
    : status === 409 ? "This project is not a Motion Graphics project."
    : status === 403 ? "Same-origin requests are required."
    : status === 400 ? "Check the Motion Graphics details and try again."
    : (message.length < 220 && !/api.key|api_key|token|secret|bearer|credential/i.test(message) ? message : "Motion Graphics is temporarily unavailable.");
  return Response.json({ error: safe }, { status, headers: { "Cache-Control": "private, no-store" } });
}
