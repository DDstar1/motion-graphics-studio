import type { SupabaseClient } from "@supabase/supabase-js";
import { GENERATED_VIDEO_BUCKET } from "./supabase.ts";

/** Resolve playback locally without session lookup, signing or network requests. */
export function publicVideoForClient(client: SupabaseClient, path: string, filename?: string) {
  if (!path.startsWith("r2:")) {
    return client.storage.from(GENERATED_VIDEO_BUCKET).getPublicUrl(path,
      filename ? { download: filename } : undefined).data.publicUrl;
  }
  const base = process.env.NEXT_PUBLIC_VIDEO_R2_PUBLIC_URL?.trim();
  if (!base) throw new Error("NEXT_PUBLIC_VIDEO_R2_PUBLIC_URL is not configured.");
  return publicR2VideoUrl(path, base);
}

export function publicR2VideoUrl(path: string, base: string) {
  const key = path.slice(3);
  if (!path.startsWith("r2:videos/") || key.split("/").some(part => part === ".." || part === "." || !part))
    throw new Error("Invalid video path.");
  const origin = new URL(base.endsWith("/") ? base : base + "/");
  if (!["https:", "http:"].includes(origin.protocol) || origin.search || origin.hash || origin.username || origin.password)
    throw new Error("Invalid public video base URL.");
  return new URL(key.split("/").map(encodeURIComponent).join("/"), origin).href;
}
