import { accountRequestCache } from './account-request-cache';

export type WalletBalance = { balance_cents: number; reserved_cents: number; free_generation: boolean; is_admin: boolean; free_clips_remaining?: number; free_clips_reserved?: number };
export type PlatformVoice = { id: string; name: string; voice_description: string; tags: string[] };
export const walletCache = accountRequestCache<WalletBalance>(60_000);
const platformCache = accountRequestCache<PlatformVoice[]>(5 * 60_000);
export function clearAccountRequests() { walletCache.clear(); platformCache.clear(); }
async function accountGet<T>(path: string, token: string): Promise<T> {
  const response = await fetch(path, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? 'Account data unavailable.');
  return body as T;
}
export function loadWallet(owner: string, token: string, force = false) {
  return walletCache.read(owner, () => accountGet<WalletBalance>('/api/wallet', token), force);
}
export function loadPlatformCatalog(owner: string, token: string, force = false) {
  return platformCache.read(owner, async () => (await accountGet<{ voices: PlatformVoice[] }>('/api/platform-voices', token)).voices ?? [], force);
}
