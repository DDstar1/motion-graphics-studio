// Referral program: an account that refers this many new accounts pays no
// Weavemotion fee (GPU cost only) while the launch offer lasts.
export const REFERRAL_TARGET = 5;

// The code from a `?ref=` link waits here until the visitor signs in.
export const REFERRAL_STORAGE_KEY = "weavemotion:referral-code";

const CODE_PATTERN = /^[a-z0-9]{4,32}$/;

export function normalizeReferralCode(value: string | null | undefined) {
  const code = value?.trim().toLowerCase() ?? "";
  return CODE_PATTERN.test(code) ? code : null;
}

export function referralLink(origin: string, code: string) {
  return `${origin}/?ref=${encodeURIComponent(code)}`;
}
