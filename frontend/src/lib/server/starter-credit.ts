import "server-only";
import { adminClient } from "./admin.ts";
import { liveNgnPerUsd } from "./exchange-rate.ts";

export const STARTER_CREDIT_ELIGIBLE_SINCE = "2026-12-17T00:00:00Z";
export class StarterCreditError extends Error {}

/** Trusted first-use repair; only the server selects the rate or account ID. */
export async function ensureStarterCredit(ownerId: string) {
  const db = adminClient();
  const existing = await db.from("comfyTR_starter_credit_grants").select("owner_id")
    .eq("owner_id",ownerId).maybeSingle();
  if (existing.error) throw new StarterCreditError("Starter credit is temporarily unavailable. Please retry shortly.");
  if (existing.data) return;
  const {data,error} = await db.auth.admin.getUserById(ownerId);
  if (error || !data.user) throw new StarterCreditError("Your account could not be verified for starter credit.");
  if (!data.user.email_confirmed_at || data.user.is_anonymous ||
    Date.parse(data.user.created_at)<Date.parse(STARTER_CREDIT_ELIGIBLE_SINCE)) return;
  try {
    const rate = await liveNgnPerUsd();
    const granted = await db.rpc("comfyTR_grant_starter_credit",{
      owner_uuid:ownerId,rate_ngn_per_usd:rate,
      account_created_at:data.user.created_at,account_email_confirmed_at:data.user.email_confirmed_at,
      account_is_anonymous:data.user.is_anonymous ?? false,
    });
    if (granted.error) throw granted.error;
  } catch {
    throw new StarterCreditError("Your starter credit could not be prepared yet. Please retry shortly.");
  }
}
