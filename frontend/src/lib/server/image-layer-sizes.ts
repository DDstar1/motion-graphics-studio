import "server-only";

/**
 * Compressed layer sizes of a public container image, keyed by the 12-hex
 * prefix that `docker pull` prints for each layer. With these, the pull lines
 * in a Vast worker's logs ("<id>: Pull complete") become an overall percentage
 * of the image instead of one layer's progress.
 *
 * Only ghcr.io is supported (all Weavemotion worker images live there, and its
 * public packages allow anonymous pull tokens). Anything else returns null and
 * the loader keeps its indeterminate "Downloading worker image" label.
 */
export type LayerSizes = Map<string, number>;

const TTL_MS = 10 * 60_000;
const cache = new Map<string, { at: number; value: Promise<LayerSizes | null> }>();

const MANIFEST_TYPES = [
  "application/vnd.oci.image.index.v1+json",
  "application/vnd.docker.distribution.manifest.list.v2+json",
  "application/vnd.oci.image.manifest.v1+json",
  "application/vnd.docker.distribution.manifest.v2+json",
].join(",");

export function parseImageRef(image: string) {
  const match = image.trim().match(/^ghcr\.io\/([a-z0-9._/-]+?)(?::([\w][\w.-]{0,127}))?(?:@(sha256:[a-f0-9]{64}))?$/);
  if (!match) return null;
  return { repository: match[1], reference: match[3] ?? match[2] ?? "latest" };
}

type Manifest = {
  layers?: { digest?: string; size?: number }[];
  manifests?: { digest?: string; platform?: { os?: string; architecture?: string } }[];
};

export function layerSizesFromManifest(manifest: Manifest): LayerSizes | null {
  const sizes: LayerSizes = new Map();
  for (const layer of manifest.layers ?? []) {
    const id = /^sha256:([a-f0-9]{12})/.exec(String(layer.digest ?? ""))?.[1];
    if (id && Number.isFinite(layer.size) && layer.size! > 0) sizes.set(id, layer.size!);
  }
  return sizes.size ? sizes : null;
}

async function fetchLayerSizes(image: string): Promise<LayerSizes | null> {
  const ref = parseImageRef(image);
  if (!ref) return null;
  const tokenResponse = await fetch(
    `https://ghcr.io/token?scope=repository:${ref.repository}:pull`, { signal: AbortSignal.timeout(8000) });
  if (!tokenResponse.ok) return null;
  const token = (await tokenResponse.json() as { token?: string }).token;
  if (!token) return null;
  const get = async (reference: string) => {
    const response = await fetch(`https://ghcr.io/v2/${ref.repository}/manifests/${reference}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: MANIFEST_TYPES }, signal: AbortSignal.timeout(8000),
    });
    return response.ok ? await response.json() as Manifest : null;
  };
  let manifest = await get(ref.reference);
  // A multi-platform index points at one manifest per platform; Vast hosts are linux/amd64.
  if (manifest?.manifests && !manifest.layers) {
    const amd64 = manifest.manifests.find(entry => entry.platform?.os === "linux" && entry.platform?.architecture === "amd64");
    manifest = amd64?.digest ? await get(amd64.digest) : null;
  }
  return manifest ? layerSizesFromManifest(manifest) : null;
}

/** Cached per image reference; a floating tag is re-read after ten minutes. */
export function imageLayerSizes(image: string | null | undefined): Promise<LayerSizes | null> {
  if (!image) return Promise.resolve(null);
  const hit = cache.get(image);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const value = fetchLayerSizes(image).catch(() => null);
  cache.set(image, { at: Date.now(), value });
  return value;
}
