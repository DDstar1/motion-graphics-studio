"use client";
import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { activityPage } from "@/lib/site-activity";

export default function SiteActivityTracker() {
  const path = usePathname();
  useEffect(() => {
    const page = activityPage(path);
    if (
      !page ||
      navigator.doNotTrack === "1" ||
      (navigator as Navigator & { globalPrivacyControl?: boolean })
        .globalPrivacyControl ||
      /bot|crawl|spider|headless/i.test(navigator.userAgent)
    )
      return;
    let active = true;
    let last = "";
    const send = async (token?: string) => {
      try {
        let visitor = localStorage.getItem("weavemotion-visitor");
        if (!visitor || !/^[a-f0-9-]{36}$/.test(visitor)) {
          visitor = crypto.randomUUID();
          localStorage.setItem("weavemotion-visitor", visitor);
        }
        const saved = JSON.parse(
          sessionStorage.getItem("weavemotion-visit") ?? "null",
        ) as { id: string; at: number } | null;
        const session =
          saved &&
          Date.now() - saved.at < 1800000 &&
          /^[a-f0-9-]{36}$/.test(saved.id)
            ? saved.id
            : crypto.randomUUID();
        sessionStorage.setItem(
          "weavemotion-visit",
          JSON.stringify({ id: session, at: Date.now() }),
        );
        const fingerprint = `${session}:${page}:${token ? "signed-in" : "anonymous"}`;
        if (!active || last === fingerprint) return;
        last = fingerprint;
        let referrer = "";
        try {
          referrer = document.referrer
            ? new URL(document.referrer).hostname.toLowerCase()
            : "";
        } catch {
          /* No full URLs retained. */
        }
        if (referrer === location.hostname) referrer = "";
        await fetch("/api/site-activity", {
          method: "POST",
          keepalive: true,
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            visitor,
            session,
            page,
            referrer,
            device: /mobile|android|iphone/i.test(navigator.userAgent)
              ? "mobile"
              : "desktop",
          }),
        });
      } catch {
        /* Analytics must never block the studio or authentication. */
      }
    };
    void (async () => {
      const session = await supabase?.auth.getSession();
      await send(session?.data.session?.access_token);
    })();
    const subscription = supabase?.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_IN")
        window.setTimeout(() => {
          void send(session?.access_token);
        }, 0);
    });
    return () => {
      active = false;
      subscription?.data.subscription.unsubscribe();
    };
  }, [path]);
  return null;
}
