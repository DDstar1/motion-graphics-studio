// Vast returns a signed object URL before its log upload is always readable.
export async function fetchStartupLog(
  url: string,
  fetcher: typeof fetch = fetch,
  pause: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms)),
): Promise<string | null> {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const response = await fetcher(url, { cache: "no-store", signal: AbortSignal.timeout(5000) });
      if (response.ok) return await response.text();
      await response.body?.cancel();
      if (![403, 404, 408, 429].includes(response.status) && response.status < 500) return null;
    } catch { /* A temporary network failure must not discard the startup check. */ }
    if (attempt < 3) await pause([1000, 2000, 3000][attempt]);
  }
  return null;
}
