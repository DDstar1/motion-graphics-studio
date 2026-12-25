"use client";

import { useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";

export type AccountIdentity = {
  signedIn: boolean | null;
  initials: string | null;
};

function initialsFor(user: User) {
  const metadata = user.user_metadata as Record<string, unknown>;
  const source = [metadata.full_name, metadata.name, metadata.user_name, user.email?.split("@")[0]]
    .find((value): value is string => typeof value === "string" && value.trim().length > 0)
    ?.trim();
  if (!source) return "";
  const parts = source.replace(/[._-]+/g, " ").split(/\s+/).filter(Boolean);
  if (parts.length > 1) return `${parts[0][0]}${parts.at(-1)?.[0] ?? ""}`.toUpperCase();
  return parts[0].slice(0, 2).toUpperCase();
}

export function useAccountIdentity(): AccountIdentity {
  const [identity, setIdentity] = useState<AccountIdentity>({ signedIn: null, initials: null });

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    const apply = (user: User | null | undefined) => {
      if (active) setIdentity(user ? { signedIn: true, initials: initialsFor(user) } : { signedIn: false, initials: null });
    };
    void supabase.auth.getSession().then(({ data }) => apply(data.session?.user));
    const { data } = supabase.auth.onAuthStateChange((_event, session) => apply(session?.user));
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  return identity;
}

export function useSignedIn() {
  return useAccountIdentity().signedIn;
}