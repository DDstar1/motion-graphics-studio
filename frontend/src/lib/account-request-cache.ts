// Browser-memory only. A new account or sign-out discards the previous account.
export function accountRequestCache<T>(ttlMs: number) {
  let owner: string | undefined;
  let value: T | undefined;
  let expires = 0;
  let pending: Promise<T> | undefined;
  let revision = 0;
  function clear() {
    owner = undefined;
    value = undefined;
    expires = 0;
    pending = undefined;
    revision++;
  }
  function peek(id: string) { return owner === id ? value : undefined; }
  async function read(id: string, load: () => Promise<T>, force = false): Promise<T> {
    if (owner !== id) { clear(); owner = id; }
    if (!force && value !== undefined && Date.now() < expires) return value;
    if (!force && pending) return pending;
    const ticket = ++revision;
    const request = load().then(result => {
      if (ticket === revision && owner === id) {
        value = result;
        expires = Date.now() + ttlMs;
      }
      return result;
    }).finally(() => { if (ticket === revision) pending = undefined; });
    pending = request;
    return request;
  }
  return { read, peek, clear };
}
