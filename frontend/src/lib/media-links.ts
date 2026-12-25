const PUBLIC_MEDIA_PREFIXES = ["references/", "audio/", "voices/", "voice-references/"];

/** Only media keys are exposed; queued dispatch payloads are never resolved. */
export function publicR2MediaUrl(path: string, base = process.env.NEXT_PUBLIC_MEDIA_R2_PUBLIC_URL ?? process.env.NEXT_PUBLIC_VIDEO_R2_PUBLIC_URL) {
  const key = path.slice(3);
  if (!path.startsWith("r2:") || !PUBLIC_MEDIA_PREFIXES.some(prefix => key.startsWith(prefix)) ||
      key.split("/").some(part => !part || part === "." || part === ".."))
    throw new Error("Invalid media path.");
  if (!base?.trim()) throw new Error("NEXT_PUBLIC_MEDIA_R2_PUBLIC_URL is not configured.");
  const root = base.trim();
  const origin = new URL(root.endsWith("/") ? root : root + "/");
  if (!["https:", "http:"].includes(origin.protocol) || origin.search || origin.hash || origin.username || origin.password)
    throw new Error("Invalid public media base URL.");
  return new URL(key.split("/").map(encodeURIComponent).join("/"), origin).href;
}
