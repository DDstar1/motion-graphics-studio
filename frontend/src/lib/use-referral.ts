"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { referralLink } from "@/lib/referrals";

export type ReferralSummary = { code: string; count: number; link: string };

// The signed-in account's referral link and how many accounts it referred.
// Null while signed out or loading; follows sign-in and sign-out.
export function useReferral(): ReferralSummary | null {
  const [summary, setSummary] = useState<ReferralSummary | null>(null);

  useEffect(() => {
    if (!supabase) return;
    const client = supabase;
    let active = true;
    async function load(signedIn: boolean) {
      if (!signedIn) {
        if (active) setSummary(null);
        return;
      }
      const { data } = await client.rpc("comfyTR_my_referrals");
      const row = Array.isArray(data) ? data[0] : null;
      if (!active || !row?.referral_code) return;
      const code = String(row.referral_code);
      setSummary({ code, count: Number(row.referred_count) || 0, link: referralLink(window.location.origin, code) });
    }
    void client.auth.getSession().then(({ data }) => load(Boolean(data.session)));
    const { data } = client.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT") void load(Boolean(session));
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  return summary;
}

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
