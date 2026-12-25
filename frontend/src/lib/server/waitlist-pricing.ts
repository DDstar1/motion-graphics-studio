import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isWaitlistOfferActive } from "@/lib/server/vast-pricing";
import { REFERRAL_TARGET } from "@/lib/referrals";

const USERS = "comfyTR_custom_users";
const WAITLIST = "comfyTR_waitlist";

function configuredCents(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

export function standardVastProfitCents() {
  return configuredCents(process.env.VAST_PROFIT_CENTS, 10);
}

export function waitlistVastProfitCents() {
  // At the current NGN rate this reduces the normal 10-cent margin by about
  // ₦100, while leaving the actual GPU cost covered.
  return configuredCents(process.env.VAST_WAITLIST_PROFIT_CENTS, 3);
}

// Accounts that referred REFERRAL_TARGET new accounts pay GPU cost only while
// the launch offer lasts.
async function hasReferralReward(client: SupabaseClient, ownerId: string) {
  if (!isWaitlistOfferActive()) return false;
  const { count, error } = await client
    .from(USERS)
    .select("id", { count: "exact", head: true })
    .eq("referred_by", ownerId);
  return !error && (count ?? 0) >= REFERRAL_TARGET;
}

export async function vastProfitCentsForOwner(client: SupabaseClient, ownerId: string) {
  if (await hasReferralReward(client, ownerId)) return 0;
  const standardProfit = standardVastProfitCents();
  const { data: user, error: userError } = await client
    .from(USERS)
    .select("email")
    .eq("id", ownerId)
    .maybeSingle();
  if (userError || !user?.email) return standardProfit;

  const email = String(user.email).trim().toLowerCase();
  if (!email) return standardProfit;
  const { data: waitlistEntry, error: waitlistError } = await client
    .from(WAITLIST)
    .select("id")
    .eq("email", email)
    .maybeSingle();
  if (waitlistError) return standardProfit;
  return waitlistEntry && isWaitlistOfferActive()
    ? waitlistVastProfitCents()
    : standardProfit;
}
