import "server-only";

import { randomUUID } from "crypto";
import path from "path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient } from "@/lib/server/admin";
import { mergeSources, type MergeClip } from "@/lib/merge-plan";
import { exportFileName } from "@/lib/server/video-cleanup";
import { r2VideoPath, videoSize } from "@/lib/server/video-storage";

type ShowcaseDefinition = { sourceProjectId: string; templateKey: string; previewClipIds?: string[]; demo?: boolean };

export const SHOWCASE_EXAMPLES: Record<string, ShowcaseDefinition> = {
  "last-train-in-kyoto": {
    sourceProjectId: "f1ad7854-110a-467c-bffb-64fb60021343",
    templateKey: "f1ad7854-110a-467c-bffb-64fb60021343",
    previewClipIds: [
      "619a61c9-6fe0-4a61-ae51-beb8f153a01a",
      "19bc71ad-d228-4b4e-9e76-5ec563f375b6",
      "23c573f4-bfc2-46e2-879f-691405c72f68",
      "1d414beb-2d6c-4076-a68e-5dd5d19518dd",
      "4ca5e2e9-7a01-4152-8827-44012ab1c4f5",
      "6d8e190b-102e-4253-bd5a-ecbfc6131459",
    ],
  },
  "light-still-on": {
    sourceProjectId: "ded2f4bb-503f-4af5-91a7-5d7d60769bca",
    templateKey: "ded2f4bb-503f-4af5-91a7-5d7d60769bca",
  },
  "last-train-to-haneul": {
    sourceProjectId: "ba860ac6-6566-425d-9473-0b320f7a4da8",
    templateKey: "ba860ac6-6566-425d-9473-0b320f7a4da8",
  },
  "red-signal-the-extraction": {
    sourceProjectId: "c6d4bfc1-5d37-413a-b65b-61f9074ee89a",
    templateKey: "c6d4bfc1-5d37-413a-b65b-61f9074ee89a",
  },
  "red-fields-of-varga": {
    sourceProjectId: "8a8d8705-1fbe-4a56-b375-4378904a2b0e",
    templateKey: "8a8d8705-1fbe-4a56-b375-4378904a2b0e",
  },
  "demo-walkthrough": {
    sourceProjectId: "ded5d12f-eaad-469a-a6de-b8c49d389b2e",
    templateKey: "ded5d12f-eaad-469a-a6de-b8c49d389b2e",
    demo: true,
  },
} as const;

export const DEMO_TEMPLATE_KEYS = new Set(
  Object.values(SHOWCASE_EXAMPLES).filter((e) => "demo" in e && e.demo).map((e) => e.templateKey),
);

export type ShowcaseExampleKey = string;

export function isShowcaseExampleKey(value: unknown): value is ShowcaseExampleKey {
  return typeof value === "string" && value in SHOWCASE_EXAMPLES;
}

type SourceReference = {
  id: string;
  name: string;
  description: string;
  bucket_id: string;
  storage_path: string;
  category: "Character" | "Location" | "Object";
};

type SourceClip = {
  id: string;
  position: number;
  title: string;
  description: string;
  duration: number;
  reference_ids: string[];
  status: "draft" | "ready" | "validated";
  image_url: string;
  video_url: string | null;
  requested_change: string | null;
  pending_description: string | null;
  technical_prompt: string | null;
  mode: "T2VA" | "Ref2VA" | null;
  end_state: string | null;
  continuity_stale: boolean;
  revision: number;
  response_id: string | null;
  continues_previous: boolean;
  suggested_references: unknown[];
  render_preset: string | null;
  quality: "draft" | "standard" | "high";
  render_profile: "standard" | "enhanced";
};

type SourceProject = {
  id: string;
  title: string;
  story: string;
  ratio: "16:9" | "9:16" | "1:1";
  style: string;
  image_url: string;
  quality: "draft" | "standard" | "high";
};

async function readSource(key: ShowcaseExampleKey) {
  const admin = adminClient();
  const configured = SHOWCASE_EXAMPLES[key as keyof typeof SHOWCASE_EXAMPLES];
  const sourceProjectId = configured?.sourceProjectId ?? await (async () => {
    const source = await admin.from("comfyTR_projects")
      .select("id").eq("example_template_key", key).not("example_published_at", "is", null).maybeSingle();
    if (source.error) throw source.error;
    if (!source.data) throw new Error("Published example not found.");
    return String(source.data.id);
  })();
  const [project, clips, links] = await Promise.all([
    admin.from("comfyTR_projects").select("id,title,story,ratio,style,image_url,quality").eq("id", sourceProjectId).single(),
    admin.from("comfyTR_clips").select("id,position,title,description,duration,reference_ids,status,image_url,video_url,requested_change,pending_description,technical_prompt,mode,end_state,continuity_stale,revision,response_id,continues_previous,suggested_references,render_preset,quality,render_profile").eq("project_id", sourceProjectId).order("position"),
    admin.from("comfyTR_project_references").select("reference_image_id,mention_name").eq("project_id", sourceProjectId),
  ]);
  if (project.error) throw project.error;
  if (clips.error) throw clips.error;
  if (links.error) throw links.error;
  const sourceReferenceIds = (links.data ?? []).map((link) => String(link.reference_image_id));
  const references = sourceReferenceIds.length
    ? await admin.from("comfyTR_reference_images").select("id,name,description,bucket_id,storage_path,category").in("id", sourceReferenceIds)
    : { data: [], error: null };
  if (references.error) throw references.error;
  return {
    admin,
    project: project.data as SourceProject,
    clips: (clips.data ?? []) as SourceClip[],
    links: links.data ?? [],
    references: (references.data ?? []) as SourceReference[],
  };
}

async function copyReference(
  admin: SupabaseClient,
  source: SourceReference,
  ownerId: string,
) {
  const id = randomUUID();
  const extension = path.extname(source.storage_path) || ".jpg";
  const storagePath = `${ownerId}/${id}/original${extension}`;
  const copied = await admin.storage.from(source.bucket_id).copy(source.storage_path, storagePath);
  if (copied.error) throw copied.error;
  const { error } = await admin.from("comfyTR_reference_images").insert({
    id,
    owner_id: ownerId,
    name: source.name,
    description: source.description,
    bucket_id: source.bucket_id,
    storage_path: storagePath,
    category: source.category,
  });
  if (error) throw error;
  return { sourceId: source.id, id, name: source.name };
}

/**
 * Gives an account a self-contained showcase copy. Reference files are copied
 * inside Supabase Storage so each account owns its editable library records.
 * Finished R2 videos remain shared immutable objects; their copied clip rows
 * are authorization boundaries, so no video bytes are duplicated or egressed.
 */
export async function ensureShowcaseProject(ownerId: string, key: ShowcaseExampleKey) {
  const admin = adminClient();
  const configured = SHOWCASE_EXAMPLES[key as keyof typeof SHOWCASE_EXAMPLES];
  // A publisher already owns the source example. Returning it directly avoids
  // seeding a second, unpublished copy into that same account.
  if (configured?.sourceProjectId) {
    const source = await admin.from("comfyTR_projects")
      .select("owner_id").eq("id", configured.sourceProjectId).maybeSingle();
    if (source.error) throw source.error;
    if (source.data?.owner_id === ownerId) return configured.sourceProjectId;
  }
  const templateKey = configured?.templateKey ?? key;
  const existing = await admin.from("comfyTR_projects")
    .select("id").eq("owner_id", ownerId).eq("example_template_key", templateKey).maybeSingle();
  if (existing.error) throw existing.error;
  if (existing.data) return String(existing.data.id);

  const source = await readSource(key);
  const projectId = randomUUID();
  try {
    const referenceCopies = await Promise.all(
      source.references.map((reference) => copyReference(source.admin, reference, ownerId)),
    );
    const refIdBySourceId = new Map(referenceCopies.map((reference) => [reference.sourceId, reference.id]));
    const nameBySourceId = new Map(referenceCopies.map((reference) => [reference.sourceId, reference.name]));
    const insertedProject = await source.admin.from("comfyTR_projects").insert({
      id: projectId,
      owner_id: ownerId,
      title: source.project.title,
      story: source.project.story,
      ratio: source.project.ratio,
      style: source.project.style,
      image_url: source.project.image_url,
      quality: source.project.quality,
      is_example: true,
      example_template_key: templateKey,
    });
    if (insertedProject.error) throw insertedProject.error;

    const insertedLinks = await source.admin.from("comfyTR_project_references").insert(
      source.links.map((link) => ({
        project_id: projectId,
        owner_id: ownerId,
        reference_image_id: refIdBySourceId.get(String(link.reference_image_id)),
        mention_name: nameBySourceId.get(String(link.reference_image_id)) ?? String(link.mention_name),
      })),
    );
    if (insertedLinks.error) throw insertedLinks.error;

    const insertedClips = await source.admin.from("comfyTR_clips").insert(source.clips.map((clip) => ({
      id: randomUUID(),
      project_id: projectId,
      owner_id: ownerId,
      position: clip.position,
      title: clip.title,
      description: clip.description,
      duration: clip.duration,
      reference_ids: clip.reference_ids.map((id) => refIdBySourceId.get(id)).filter(Boolean),
      status: clip.status,
      image_url: clip.image_url,
      // R2 source objects are immutable showcase media. A copied clip row is
      // still owner-scoped and is the only way the signing route exposes it.
      video_url: clip.video_url,
      requested_change: clip.requested_change,
      pending_description: clip.pending_description,
      technical_prompt: clip.technical_prompt,
      mode: clip.mode,
      end_state: clip.end_state,
      continuity_stale: clip.continuity_stale,
      revision: clip.revision,
      response_id: clip.response_id,
      continues_previous: clip.continues_previous,
      suggested_references: clip.suggested_references,
      render_preset: clip.render_preset,
      quality: clip.quality,
      render_profile: clip.render_profile === "enhanced" ? "enhanced" : "standard",
    })));
    if (insertedClips.error) throw insertedClips.error;
    return projectId;
  } catch (error) {
    await source.admin.from("comfyTR_projects").delete().eq("id", projectId).eq("owner_id", ownerId);
    throw error;
  }
}

export async function listPublishedShowcaseKeys() {
  const published = await adminClient().from("comfyTR_projects")
    .select("example_template_key").eq("is_example", true).not("example_published_at", "is", null);
  if (published.error) throw published.error;
  return (published.data ?? []).flatMap((row) => typeof row.example_template_key === "string" ? [row.example_template_key] : []);
}

export async function ensureAllShowcaseProjects(ownerId: string) {
  const keys = await listPublishedShowcaseKeys();
  return Promise.all(keys.map((key) => ensureShowcaseProject(ownerId, key)));
}

export async function signedShowcasePreview(key: ShowcaseExampleKey, clipNumber = 1) {
  if (clipNumber === 0) return signedShowcaseFullPreview(key);
  const example = SHOWCASE_EXAMPLES[key as keyof typeof SHOWCASE_EXAMPLES];
  const preview = example?.previewClipIds?.[clipNumber - 1];
  const admin = adminClient();
  if (preview) {
    const clip = await admin.from("comfyTR_clips").select("video_url").eq("id", preview).single();
    if (clip.error) throw clip.error;
    return clip.data.video_url;
  }
  if (!example?.sourceProjectId) return null;
  const clips = await admin.from("comfyTR_clips")
    .select("video_url")
    .eq("project_id", example.sourceProjectId)
    .not("video_url", "is", null)
    .order("position");
  if (clips.error) throw clips.error;
  return clips.data[clipNumber - 1]?.video_url ?? null;
}

/** Returns the current merged export for the curated source project, if it exists. */
async function signedShowcaseFullPreview(key: ShowcaseExampleKey) {
  const sourceProjectId = SHOWCASE_EXAMPLES[key as keyof typeof SHOWCASE_EXAMPLES]?.sourceProjectId;
  if (!sourceProjectId) return null;
  const admin = adminClient();
  const [project, clips] = await Promise.all([
    admin.from("comfyTR_projects").select("owner_id").eq("id", sourceProjectId).single(),
    admin.from("comfyTR_clips").select("id,status,video_url,continues_previous").eq("project_id", sourceProjectId).order("position"),
  ]);
  if (project.error) throw project.error;
  if (clips.error) throw clips.error;
  let sources: string[];
  try { sources = mergeSources((clips.data ?? []) as MergeClip[]); }
  catch { return null; }
  const exportPath = r2VideoPath(`${project.data.owner_id}/${sourceProjectId}/exports/${exportFileName(sources)}`);
  try {
    await videoSize(exportPath);
    return exportPath;
  } catch {
    // Extender's final continued clip already contains the entire take. This
    // lets a single-chain showcase remain playable before a separate FFmpeg
    // export has been saved; multi-chain stories still require that export.
    return sources.length === 1 ? sources[0] : null;
  }
}
