"use client";

import { useEffect, useRef } from "react";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { identifyUser, resetUser } from "@/lib/mixpanel";
import { supabase } from "@/lib/supabase";
import { normalizeReferralCode, REFERRAL_STORAGE_KEY } from "@/lib/referrals";
import { joinWaitlistNow } from "@/lib/waitlist-join";

// Remembers which account already joined the waitlist in this browser session,
// so the join runs once per session rather than on every page.
const WAITLIST_SESSION_KEY = "weavemotion:waitlist-joined-for";

function read(storage: Storage | undefined, key: string) {
  try { return storage?.getItem(key) ?? null; }
  catch { return null; }
}

function write(storage: Storage | undefined, key: string, value: string | null) {
  try {
    if (value === null) storage?.removeItem(key);
    else storage?.setItem(key, value);
  } catch { /* storage unavailable: the work simply repeats next time */ }
}

async function claimReferral(client: SupabaseClient, code: string | null) {
  if (!code) return;
  const { error } = await client.rpc("comfyTR_claim_referral", { submitted_code: code });
  // Any answer from the database is final for this code (claimed, already
  // claimed, too old, invalid or own code). Keep it only on network errors.
  if (!error) write(window.localStorage, REFERRAL_STORAGE_KEY, null);
}

async function ensureOnWaitlist(userId: string) {
  if (read(window.sessionStorage, WAITLIST_SESSION_KEY) === userId) return;
  if (await joinWaitlistNow()) write(window.sessionStorage, WAITLIST_SESSION_KEY, userId);
}

// Work that waits for sign-in, on any page: a `?ref=` code is remembered and
// then recorded against the account (the database only accepts it from a new
// account, once, and never for the account's own code), and every signed-in
// Weavemotion account is added to the waitlist.
export default function AccountActions() {
  const identifiedUserId = useRef<string | null>(null);

  useEffect(() => {
    const fromUrl = normalizeReferralCode(new URLSearchParams(window.location.search).get("ref"));
    if (fromUrl) write(window.localStorage, REFERRAL_STORAGE_KEY, fromUrl);
    if (!supabase) return;
    const client = supabase;
    let running = false;

    function identify(user: User) {
      if (identifiedUserId.current === user.id) return;
      if (identifiedUserId.current) resetUser();
      const metadata = user.user_metadata as Record<string, unknown>;
      const fullName = typeof metadata.full_name === "string" ? metadata.full_name : undefined;
      identifyUser(user.id, {
        ...(user.email ? { $email: user.email } : {}),
        ...(fullName ? { $name: fullName } : {}),
      });
      identifiedUserId.current = user.id;
    }

    async function run(user: User | null | undefined) {
      if (!user || running) return;
      identify(user);
      running = true;
      try {
        await claimReferral(client, fromUrl ?? normalizeReferralCode(read(window.localStorage, REFERRAL_STORAGE_KEY)));
        await ensureOnWaitlist(user.id);
      } finally {
        running = false;
      }
    }

    void client.auth.getSession().then(({ data }) => run(data.session?.user));
    const { data } = client.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") {
        if (identifiedUserId.current) resetUser();
        identifiedUserId.current = null;
        return;
      }
      if (event === "SIGNED_IN") void run(session?.user);
    });
    return () => data.subscription.unsubscribe();
  }, []);
  return null;
}
