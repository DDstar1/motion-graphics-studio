// Only large reference images are shrunk in the browser before upload. The
// video model scales references down to the render size (about 1024 px at
// most), so large originals only cost upload time and storage.
const MAX_SIDE = 2048;
const QUALITY = 0.92;
const OPTIMIZE_ABOVE_BYTES = 1024 * 1024;

export async function optimizeReferenceImage(file: File): Promise<File> {
  // Preserve every image of 1 MB or less exactly as the creator supplied it,
  // including unusually large dimensions at a small file size.
  if (file.size <= OPTIMIZE_ABOVE_BYTES) return file;

  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const width = Math.round(bitmap.width * scale);
    const height = Math.round(bitmap.height * scale);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return file;
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", QUALITY));
    // Browsers without WebP encoding return PNG or nothing; keep the original then.
    if (!blob || blob.type !== "image/webp" || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".webp", { type: "image/webp" });
  } catch {
    return file;
  } finally {
    bitmap?.close();
  }
}
