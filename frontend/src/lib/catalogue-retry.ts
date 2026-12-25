/** Delay before the narrator voice list is fetched again.
 * A healthy list refreshes every minute; after a failure it retries quickly
 * (2 s, 4 s, 8 s … up to a minute) so a brief hiccup clears by itself. */
export function nextCatalogueDelay(failures: number, available: boolean) {
  if (available && failures === 0) return 60_000;
  return Math.min(60_000, 2_000 * 2 ** Math.max(0, failures - 1));
}

/** Label suffix for the ElevenLabs engine option. */
export function elevenEngineSuffix(catalogue: { available: boolean } | null) {
  if (!catalogue) return " · loading…";
  return catalogue.available ? "" : " · temporarily unavailable";
}
