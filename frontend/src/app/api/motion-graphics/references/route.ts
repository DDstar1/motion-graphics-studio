import sharp from "sharp";
import { z } from "zod";
import { deleteMedia, uploadMedia, writeMediaJsonVersion } from "@/lib/server/video-storage";
import { apiError, authorizedProject, checkOrigin, projectInput } from "../shared";
import { imageBrief, previewImages } from "./storage";

function conflict() {
  return Response.json({ error: "These images changed elsewhere. Reload the project and try again." }, { status: 409 });
}

export async function POST(request: Request) {
  try {
    checkOrigin(request);
    const { projectId } = projectInput.parse(Object.fromEntries(new URL(request.url).searchParams));
    const { store, references } = await authorizedProject(request, projectId);
    if (references.length >= 8)
      return Response.json({ error: "Remove an image before adding another." }, { status: 400 });
    const file = (await request.formData()).get("file");
    if (!(file instanceof File) || file.size > 4 * 1024 * 1024 || !["image/png", "image/jpeg", "image/webp"].includes(file.type))
      return Response.json({ error: "Choose a PNG, JPEG or WebP under 4 MB after resizing." }, { status: 400 });
    const image = sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 50000000 });
    const format = await image.metadata().then(meta => meta.format).catch(() => null);
    const bytes = format && ["png", "jpeg", "webp"].includes(format)
      ? await image.rotate().resize(2048, 2048, { fit: "inside", withoutEnlargement: true }).webp({ quality: 92 }).toBuffer().catch(() => null)
      : null;
    if (!bytes) return Response.json({ error: "Couldn’t read this image. Choose another file." }, { status: 400 });
    const id = crypto.randomUUID();
    const name = file.name.replace(/\.[^.]+$/, "").trim().slice(0, 120) || "Reference";
    const items = [...store.items, { id, name }];
    const path = store.imagePath(id);
    await uploadMedia(path, bytes, "image/webp");
    if (!await writeMediaJsonVersion(store.index, items, store.etag)) {
      await deleteMedia([path]);
      return conflict();
    }
    return Response.json({ images: await previewImages(store, items) });
  } catch (error) { return apiError(error); }
}

export async function DELETE(request: Request) {
  try {
    checkOrigin(request);
    const { projectId, id } = projectInput.extend({ id: z.uuid() }).parse(await request.json());
    const { store } = await authorizedProject(request, projectId, true);
    const items = store.items.filter(item => item.id !== id);
    if (items.length !== store.items.length) {
      if (!await writeMediaJsonVersion(store.index, items, store.etag)) return conflict();
      await deleteMedia([store.imagePath(id)]);
    }
    return Response.json({ images: await previewImages(store, items) });
  } catch (error) { return apiError(error); }
}

export async function PATCH(request: Request) {
  try {
    checkOrigin(request);
    const { projectId, id, description, previous } = projectInput.extend({
      id: z.uuid(), description: imageBrief, previous: imageBrief,
    }).parse(await request.json());
    const { store, references } = await authorizedProject(request, projectId);
    const original = store.items.find(item => item.id === id);
    if (!original) {
      const linked = references.find(item => item.id === id);
      if (!linked || (linked.description ?? "") !== previous) return conflict();
      const linkedIds = new Set(references.filter(item => !store.items.some(upload => upload.id === item.id)).map(item => item.id));
      const briefs = { ...Object.fromEntries(Object.entries(store.briefs).filter(([key]) => linkedIds.has(key))), [id]: description };
      if (!await writeMediaJsonVersion(store.briefsIndex, briefs, store.briefsEtag)) return conflict();
      return Response.json({ images: await previewImages(store), referenceBriefs: briefs });
    }
    if ((original.description ?? "") !== previous) return conflict();
    const items = store.items.map(item => item.id === id ? { ...item, description } : item);
    const images = await previewImages(store, items);
    if (!await writeMediaJsonVersion(store.index, items, store.etag)) return conflict();
    return Response.json({ images });
  } catch (error) { return apiError(error); }
}
