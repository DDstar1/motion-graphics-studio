import { createHash } from "node:crypto";

/** Stable account-scoped IDs prevent a repeated click from buying the same audio twice. */
export function elevenAssetId(owner: string, input: unknown) {
  const hash = createHash("sha256").update(JSON.stringify(["elevenlabs-v1", owner, input])).digest("hex").slice(0, 32);
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20)}`;
}

