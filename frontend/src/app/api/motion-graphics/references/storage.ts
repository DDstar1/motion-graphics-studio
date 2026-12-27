import "server-only";
import { z } from "zod";
import { r2VideoPath, readMediaJsonVersion, signedMediaUrl } from "@/lib/server/video-storage";

export const imageBrief = z.string().trim().max(1000);
const entries = z.array(z.object({ id: z.uuid(), name: z.string().max(120), description: imageBrief.optional() })).max(8);
export type Entry = z.infer<typeof entries>[number];

// The project deletion route cleans this entire account/project prefix.
export async function projectImages(owner: string, project: string) {
  const prefix = r2VideoPath(`${owner}/${project}/motion-references/`);
  const index = prefix + "images.json";
  const record = await readMediaJsonVersion<unknown>(index);
  const items = record ? entries.parse(record.value) : [];
  const briefsIndex = prefix + "briefs.json";
  const briefRecord = await readMediaJsonVersion<unknown>(briefsIndex);
  const briefs = briefRecord ? z.record(z.uuid(), imageBrief).parse(briefRecord.value) : {};
  const imagePath = (id: string) => prefix + id + ".webp";
  return { index, items, imagePath, etag: record?.etag ?? null, briefsIndex, briefs, briefsEtag: briefRecord?.etag ?? null };
}

export async function previewImages(store: Awaited<ReturnType<typeof projectImages>>, items = store.items) {
  return Promise.all(items.map(async item => ({
    ...item, url: await signedMediaUrl(store.imagePath(item.id)),
  })));
}
