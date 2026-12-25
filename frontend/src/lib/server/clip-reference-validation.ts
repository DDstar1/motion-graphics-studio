import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { referenceMentionError, referenceMentionParts } from "../reference-mentions.ts";
import { referenceBindingError } from "../reference-linking.ts";

// Validate saved text against owned, active project images before any render is
// charged or dispatched. Quoted captions and speech need no image lookup.
export async function clipReferenceMentionError(client: SupabaseClient, ownerId: string, projectId: string, brief: string, compiledReferenceIds?: string[]) {
  if (compiledReferenceIds === undefined && !referenceMentionParts(brief, []).some(part => part.mention)) return null;
  const links = await client.from("comfyTR_project_references").select("reference_image_id")
    .eq("project_id", projectId).eq("owner_id", ownerId);
  if (links.error) throw new Error("Project references could not be checked. Reload and try again.");
  const ids = (links.data ?? []).map(link => String(link.reference_image_id));
  if (!ids.length) return referenceMentionError(brief, [], []);
  const images = await client.from("comfyTR_reference_images").select("id,name,slug")
    .eq("owner_id", ownerId).is("archived_at", null).in("id", ids);
  if (images.error) throw new Error("Project reference images could not be checked. Reload and try again.");
  return referenceMentionError(brief, images.data ?? [], ids)
    ?? (compiledReferenceIds ? referenceBindingError(brief, images.data ?? [], ids, compiledReferenceIds) : null);
}
