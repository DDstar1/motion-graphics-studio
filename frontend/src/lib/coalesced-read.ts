/**
 * Share one slow or rate-limited read between callers: concurrent calls join the
 * request in flight, and a successful result is reused for `ttlMs`. Failures are
 * never cached. A ttl of 0 or less disables sharing entirely.
 */
export function coalescedRead<T>(read: () => Promise<T>, ttlMs: number, now: () => number = Date.now) {
  let cached: { value: T; at: number } | undefined;
  let inFlight: Promise<T> | undefined;
  return (): Promise<T> => {
    if (ttlMs <= 0) return read();
    if (cached && now() - cached.at < ttlMs) return Promise.resolve(cached.value);
    inFlight ??= read()
      .then((value) => { cached = { value, at: now() }; return value; })
      .finally(() => { inFlight = undefined; });
    return inFlight;
  };
}

/** Vast allows about 10 instance-list requests per window for the whole account. */
export const VAST_INSTANCE_LIST_TTL_MS = process.env.NODE_TEST_CONTEXT ? 0 : 4000;
