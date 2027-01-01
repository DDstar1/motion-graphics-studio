"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { authReturnPath } from "@/lib/auth-return";

export default function AuthCallback() {
  const completion = useRef<Promise<string> | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    completion.current ??= (async () => {
      const url = new URL(window.location.href);
      const code = url.searchParams.get("code");
      const next = authReturnPath(url.searchParams.get("next"));
      const rejected = url.searchParams.has("error") || Boolean(url.hash);
      // Remove grants from browser history before rendering any account UI.
      window.history.replaceState(null, "", "/auth/callback");
      if (!supabase || rejected) throw new Error("Sign-in failed");
      if (code) {
        const { error } = await supabase.auth.exchangeCodeForSession(code);
        if (error) throw new Error("Sign-in failed");
      }
      const { data } = await supabase.auth.getSession();
      if (!data.session) throw new Error("Sign-in failed");
      return next;
    })();
    void completion.current.then(
      (next) => {
        if (active) window.location.replace(next);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, []);
  return (
    <main style={{ maxWidth: 520, margin: "15vh auto", padding: 28 }}>
      <h1>
        {failed ? "Please start sign-in again" : "Completing your sign-in…"}
      </h1>
      <p>
        {failed
          ? "This sign-in link could not be completed. Open Weavemotion in the browser where you started and try again."
          : "You’ll return to Weavemotion in a moment."}
      </p>
      {failed && <Link href="/">Return to Weavemotion</Link>}
    </main>
  );
}
