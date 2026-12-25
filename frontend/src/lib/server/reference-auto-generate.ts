import "server-only";
import OpenAI from "openai";
import sharp from "sharp";
import { adminClient } from "./admin.ts";
import { uploadMedia, r2MediaPath } from "./video-storage.ts";
import { recordUsage, imageGenerationUsage } from "./generation-usage.ts";
import { CREDITS_EXHAUSTED_MESSAGE, isOpenAIFundingError } from "../credit-support.ts";

// High threshold: only reuse truly identical descriptions (same suggestion on multiple clips).
// A lower value causes the style-prefix boilerplate to dominate embeddings and matches
// unrelated references, producing the wrong image under the wrong @handle.
const SIMILARITY_THRESHOLD = 0.92;
const MAX_REFS_PER_PROJECT = 7;

type SuggestedRef = { name: string; description: string; category?: string; source?: string };
type SuggestionState = "pending" | "generating" | "failed";
type AutoAttachResult = { attached: number; failed: number; pending: number; resolvedClipIds: string[] };

const RETRY_MESSAGE = "We couldn't create this image. Try again, upload an image, or choose one from your library.";
const CAPACITY_MESSAGE = "This project has reached its automatic reference-image limit. Choose an existing image or remove a suggestion.";

function client() {
  return new OpenAI({ apiKey: process.env.CHATGPT_KEY });
}

async function embedText(text: string): Promise<number[]> {
  const res = await client().embeddings.create({
    model: "text-embedding-3-small",
    input: text.slice(0, 8000),
  });
  return res.data[0].embedding;
}

async function findSimilarReference(ownerId: string, embedding: number[], excludeIds: ReadonlySet<string> = new Set()) {
  const result = await adminClient().rpc("comfyTR_find_similar_reference", {
    owner_uuid: ownerId,
    query_embedding: embedding,
    match_threshold: SIMILARITY_THRESHOLD,
  });
  if (result.error) throw result.error;
  const rows = Array.isArray(result.data) ? result.data : [];
  const match = rows.find((r: { id: string }) => !excludeIds.has(r.id));
  return (match as { id: string; name: string; storage_path: string } | undefined) ?? null;
}

async function generateAndStore(ownerId: string, suggestion: SuggestedRef, targetSlug: string, excludeIds: ReadonlySet<string> = new Set()): Promise<string> {
  const isCharacter = (suggestion.category ?? "Character") === "Character";
  const raw = suggestion.description.slice(0, 1000);
  const prompt = isCharacter
    ? `Full-body portrait on a plain white background, only the character visible, no environment or props. ${raw}`
    : raw;
  const embedding = await embedText(prompt).catch(error => { throw isOpenAIFundingError(error) ? new Error(CREDITS_EXHAUSTED_MESSAGE) : error; });

  // Reuse an existing image only when its description is nearly identical (same suggestion
  // appearing on multiple clips) AND the reference's own name matches the target @handle.
  // A name mismatch means a different subject was matched — generate fresh instead.
  const similar = await findSimilarReference(ownerId, embedding, excludeIds);
  if (similar) {
    const nameSlug = slugify(similar.name);
    if (nameSlug === targetSlug || nameSlug.replace(/-/g, "_") === targetSlug) return similar.id;
  }

  const image = await client().images.generate({
    model: "gpt-image-2.5-flare",
    prompt,
    n: 1,
    size: "1024x1024",
    quality: "low",
  }).catch(error => { throw isOpenAIFundingError(error) ? new Error(CREDITS_EXHAUSTED_MESSAGE) : error; });
  const imgData = image.data?.[0];
  if (!imgData) throw new Error("gpt-image-2.5-flare did not return an image.");

  const refId = crypto.randomUUID();

  let rawBytes: Buffer;
  if (imgData.b64_json) {
    rawBytes = Buffer.from(imgData.b64_json, "base64");
  } else if (imgData.url) {
    const downloaded = await fetch(imgData.url, { signal: AbortSignal.timeout(30_000) });
    if (!downloaded.ok) throw new Error("Could not download generated image.");
    rawBytes = Buffer.from(await downloaded.arrayBuffer());
  } else {
    throw new Error("gpt-image-2.5-flare returned no image data.");
  }

  // Resize to 720×720 and convert to WebP, matching the manual-upload optimization pipeline.
  const optimized = await sharp(rawBytes, { failOn: "none" })
    .resize({ width: 720, height: 720, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 85, effort: 4 })
    .toBuffer();
  const bytes = new Uint8Array(optimized);

  const key = `references/${ownerId}/${refId}/original.webp`;
  const storagePath = r2MediaPath(key);
  await uploadMedia(storagePath, bytes, "image/webp");

  const inserted = await adminClient().rpc("comfyTR_insert_generated_reference", {
    ref_uuid: refId,
    owner_uuid: ownerId,
    ref_name: suggestion.name.slice(0, 200),
    ref_description: suggestion.description.slice(0, 2400),
    ref_category: suggestion.category ?? "Character",
    ref_storage_path: storagePath,
    ref_generation_prompt: prompt,
    ref_embedding: embedding,
  });
  if (inserted.error) throw inserted.error;

  void recordUsage(imageGenerationUsage(
    { model: "gpt-image-2.5-flare", usage: (image as { usage?: unknown }).usage as Parameters<typeof imageGenerationUsage>[0]["usage"] },
    refId, ownerId, "Auto reference",
  ));

  return refId;
}

/** Change one suggestion on every clip that has it, or remove it with a null patch. */
async function updateSuggestion(
  db: ReturnType<typeof adminClient>,
  ownerId: string,
  projectId: string,
  name: string,
  patch: Record<string, string> | null,
): Promise<string[]> {
  const { data, error } = await db.rpc("comfyTR_update_suggested_reference", {
    owner_uuid: ownerId, project_uuid: projectId, suggestion_name: name, patch,
  });
  if (error) throw error;
  return (data ?? []) as string[];
}

async function setSuggestionState(
  db: ReturnType<typeof adminClient>,
  ownerId: string,
  projectId: string,
  name: string,
  autoStatus: SuggestionState,
  autoError?: string,
) {
  await updateSuggestion(db, ownerId, projectId, name, {
    autoStatus,
    ...(autoError ? { autoError } : {}),
    // Lets the page tell an image in progress from one that was interrupted.
    ...(autoStatus === "generating" ? { autoStartedAt: new Date().toISOString() } : {}),
  });
}

function slugify(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 100) || "ref";
}

/** Extract @handles from clip descriptions to find the mention name the director assigned. */
function findMentionHandle(suggestionName: string, descriptions: string[]): string | null {
  const handles = descriptions.flatMap(desc =>
    [...desc.matchAll(/(?<![a-z0-9_])@([a-z0-9_-]+)/gi)].map(m => m[1].toLowerCase())
  );
  if (!handles.length) return null;
  // Normalize both the name and handles to hyphenated slug for comparison.
  const nameSlug = slugify(suggestionName);
  const words = suggestionName.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/);
  for (const handle of handles) {
    // Direct slug match: "warm_adult" name → slug "warm-adult" matches handle "warm_adult" → "warm-adult"
    if (handle.replace(/_/g, "-") === nameSlug) return handle;
    // Exact first-word match: "moss" matches "moss-coat-traveller" suggestion
    if (words[0] === handle) return handle;
    // Handle is any prefix word sequence of the name
    const handleWords = handle.split(/-+/);
    if (handleWords.every((hw, i) => words[i] === hw)) return handle;
  }
  return null;
}

/**
 * Generate and attach a single suggested reference for a project.
 * Returns the new reference image id and the clip IDs that had the suggestion cleared (for Director revision).
 */
export async function generateOneSuggestedReference(
  ownerId: string,
  projectId: string,
  suggestion: SuggestedRef,
  clipDescriptions: string[] = [],
): Promise<{ refId: string; affectedClipIds: string[] }> {
  if (suggestion.source === "upload")
    throw new Error("Upload a real screenshot or photo for this reference. It is not generated.");
  const db = adminClient();
  const existing = await db.from("comfyTR_project_references")
    .select("mention_name, reference_image_id")
    .eq("project_id", projectId).eq("owner_id", ownerId);
  if (existing.error) throw existing.error;

  const usedNames = new Set(existing.data.map(r => r.mention_name));
  const claimedRefIds = new Set<string>(existing.data.map(r => r.reference_image_id));
  const handle = clipDescriptions.length ? findMentionHandle(suggestion.name, clipDescriptions) : null;
  const slug = handle ?? slugify(suggestion.name);

  if (usedNames.has(slug)) {
    // Already attached — clear the suggestion and return existing id
    const existingRefId = existing.data.find(r => r.mention_name === slug)?.reference_image_id;
    if (!existingRefId) throw new Error("Reference already attached but id not found.");
    const affectedClipIds = await updateSuggestion(db, ownerId, projectId, suggestion.name, null);
    return { refId: existingRefId, affectedClipIds };
  }
  if (existing.data.length >= MAX_REFS_PER_PROJECT) throw new Error(CAPACITY_MESSAGE);

  await setSuggestionState(db, ownerId, projectId, suggestion.name, "generating");
  try {
    const refId = await generateAndStore(ownerId, suggestion, slug, claimedRefIds);
    const existingRow = await db.from("comfyTR_project_references")
      .select("mention_name")
      .eq("project_id", projectId).eq("reference_image_id", refId).maybeSingle();
    if (existingRow.error) throw existingRow.error;
    if (existingRow.data) {
      if (existingRow.data.mention_name !== slug) {
        const renamed = await db.from("comfyTR_project_references")
          .update({ mention_name: slug })
          .eq("project_id", projectId).eq("reference_image_id", refId);
        if (renamed.error) throw renamed.error;
      }
    } else {
      const insert = await db.from("comfyTR_project_references").insert({
        project_id: projectId,
        reference_image_id: refId,
        owner_id: ownerId,
        mention_name: slug,
      });
      if (insert.error) throw insert.error;
    }
    const affectedClipIds = await updateSuggestion(db, ownerId, projectId, suggestion.name, null);
    return { refId, affectedClipIds };
  } catch (err) {
    await setSuggestionState(db, ownerId, projectId, suggestion.name, "failed", RETRY_MESSAGE)
      .catch(() => {});
    throw err;
  }
}

export async function autoAttachSuggestedReferences(
  ownerId: string,
  projectId: string,
  suggestedRefs: SuggestedRef[],
  clipDescriptions?: string[],
): Promise<AutoAttachResult> {
  // Real screens and products wait for the creator's own upload; generating
  // them would invent the interface and its text.
  suggestedRefs = suggestedRefs.filter(reference => reference.source !== "upload");
  if (!suggestedRefs.length) return { attached: 0, failed: 0, pending: 0, resolvedClipIds: [] };
  const db = adminClient();

  const existing = await db.from("comfyTR_project_references")
    .select("mention_name, reference_image_id")
    .eq("project_id", projectId).eq("owner_id", ownerId);
  if (existing.error) {
    await Promise.allSettled(suggestedRefs.map((reference) =>
      setSuggestionState(db, ownerId, projectId, reference.name, "failed", RETRY_MESSAGE)));
    throw existing.error;
  }

  const usedNames = new Set(existing.data.map(r => r.mention_name));
  const existingReferenceIds = new Map(existing.data.map(r => [r.mention_name, r.reference_image_id]));
  const budget = Math.max(0, MAX_REFS_PER_PROJECT - existing.data.length);

  const unique = new Map<string, SuggestedRef>();
  for (const ref of suggestedRefs) {
    if (!unique.has(ref.name)) unique.set(ref.name, ref);
  }
  // Track reference IDs already claimed so each new suggestion gets its own image.
  const claimedRefIds = new Set<string>(existing.data.map(r => r.reference_image_id));

  const resolvedNames = new Set<string>();

  let added = 0;
  let failed = 0;
  for (const [name, suggestion] of unique) {
    const handle = clipDescriptions?.length ? findMentionHandle(name, clipDescriptions) : null;
    const slug = handle ?? slugify(name);
    if (usedNames.has(slug)) {
      // Already attached from a previous run — still count it as resolved.
      const existingRefId = existingReferenceIds.get(slug);
      if (existingRefId) {
        resolvedNames.add(name);
      }
      continue;
    }
    if (added >= budget) {
      failed++;
      await setSuggestionState(db, ownerId, projectId, name, "failed", CAPACITY_MESSAGE);
      continue;
    }
    try {
      await setSuggestionState(db, ownerId, projectId, name, "generating");
      const refId = await generateAndStore(ownerId, suggestion, slug, claimedRefIds);
      claimedRefIds.add(refId);
      // The PK is (project_id, reference_image_id). If the same image was already attached
      // under a different mention_name (e.g. from an earlier run), update it in place.
      const existingRow = await db.from("comfyTR_project_references")
        .select("mention_name")
        .eq("project_id", projectId).eq("reference_image_id", refId).maybeSingle();
      if (existingRow.error) throw existingRow.error;
      if (!existingRow.error && existingRow.data) {
        if (existingRow.data.mention_name !== slug) {
          const renamed = await db.from("comfyTR_project_references")
            .update({ mention_name: slug })
            .eq("project_id", projectId).eq("reference_image_id", refId);
          if (renamed.error) throw renamed.error;
        }
        usedNames.add(slug); existingReferenceIds.set(slug, refId);
        added++; resolvedNames.add(name);
      } else {
        const insert = await db.from("comfyTR_project_references").insert({
          project_id: projectId,
          reference_image_id: refId,
          owner_id: ownerId,
          mention_name: slug,
        });
        if (insert.error) throw insert.error;
        usedNames.add(slug); existingReferenceIds.set(slug, refId);
        added++; resolvedNames.add(name);
      }
    } catch (err) {
      console.error("auto-reference skipped:", name, err instanceof Error ? err.message : err);
      failed++;
      try {
        await setSuggestionState(db, ownerId, projectId, name, "failed", RETRY_MESSAGE);
      } catch (stateError) {
        console.error("auto-reference status update failed:", name, stateError instanceof Error ? stateError.message : stateError);
      }
    }
  }

  // Clear resolved suggestions from each clip so the "Image needed" prompt disappears.
  // Do NOT update reference_ids here: the director revision (triggered after this call)
  // will add <Picture N> tags and update reference_ids for each affected clip.
  const resolved = new Set<string>();
  for (const name of resolvedNames)
    for (const clipId of await updateSuggestion(db, ownerId, projectId, name, null)) resolved.add(clipId);
  const resolvedClipIds = [...resolved];
  return { attached: resolvedNames.size, failed, pending: Math.max(0, unique.size - resolvedNames.size - failed), resolvedClipIds };
}
