"use client";

import { useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { ArrowRight, Check, LoaderCircle } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { isWaitlistOfferActive, WAITLIST_OFFER_DISCOUNT_PERCENT } from "@/lib/server/vast-pricing";
import { joinWaitlistNow, WAITLIST_JOINED_EVENT, type WaitlistPlace } from "@/lib/waitlist-join";
import { AuthForm } from "./studio-forms";
import styles from "@/app/landing.module.css";

type WaitlistEntry = WaitlistPlace;

// Every Weavemotion account is on the waitlist: signed-in visitors see their
// place (joining again is harmless), and "Join the waitlist" asks signed-out
// visitors to sign in; the join then happens automatically (AccountActions).
export default function Waitlist() {
  const [entries, setEntries] = useState<WaitlistEntry[]>([]);
  const [user, setUser] = useState<User | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [error, setError] = useState("");
  const [joined, setJoined] = useState<WaitlistEntry>();
  const waitlistOfferActive = isWaitlistOfferActive();

  async function refresh() {
    if (!supabase) return;
    const { data } = await supabase.rpc("comfyTR_public_waitlist");
    if (data) setEntries(data as WaitlistEntry[]);
  }

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    void supabase.rpc("comfyTR_public_waitlist").then(({ data }) => {
      if (active && data) setEntries(data as WaitlistEntry[]);
    });
    void supabase.auth.getSession().then(({ data }) => {
      if (active) setUser(data.session?.user ?? null);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      if (active) setUser(session?.user ?? null);
    });
    const onJoined = (event: Event) => {
      setJoined((event as CustomEvent<WaitlistEntry>).detail);
      void refresh();
    };
    window.addEventListener(WAITLIST_JOINED_EVENT, onJoined);
    return () => {
      active = false;
      data.subscription.unsubscribe();
      window.removeEventListener(WAITLIST_JOINED_EVENT, onJoined);
    };
  }, []);

  // A signed-in account is already on the list; fetch its place to show it.
  useEffect(() => {
    if (!user) return;
    let active = true;
    void joinWaitlistNow().then((place) => {
      if (active && !place) setError("We could not load your place. Please refresh the page.");
    });
    return () => { active = false; };
  }, [user]);

  return (
    <div className={styles.waitlistCard}>
      {joined ? (
        <div className={styles.success} role="status">
          <span><Check size={24} /></span>
          <small>YOUR PLACE IS RESERVED</small>
          <strong>#{joined.queue_position}</strong>
          <p>{joined.masked_email} is on the list.{waitlistOfferActive ? ` Your waitlist offer is approximately ${WAITLIST_OFFER_DISCOUNT_PERCENT}% off through November 1.` : " We’ll email you when access opens."}</p>
        </div>
      ) : (
        <div className={styles.waitlistJoin}>
          <div className={styles.formHeading}><div><small>JOIN THE EARLY LIST</small><strong>{entries.length ? `${entries.length} ${entries.length === 1 ? "creator" : "creators"} waiting` : "Reserve your position"}</strong></div><span>{String(entries.length + 1).padStart(2, "0")}</span></div>
          <p className={styles.waitlistNote}>
            {user
              ? <>Saving your place for <strong>{user.email}</strong>.</>
              : "Every Weavemotion account is on the waitlist. Sign in or create a free account to reserve your place."}
          </p>
          {error && <p className={styles.formError} role="alert">{error}</p>}
          {user ? (
            <button type="button" disabled><LoaderCircle className={styles.spin} size={18} /> Saving your place</button>
          ) : (
            <button type="button" onClick={() => setAuthOpen(true)}>Join the waitlist <ArrowRight size={18} /></button>
          )}
          <p className={styles.privacy}>Your full email stays private. Only a masked version appears below.</p>
        </div>
      )}
      {entries.length > 0 && (
        <div className={styles.queue}>
          <div><strong>Launch queue</strong><span>LIVE POSITIONS</span></div>
          <ol>{entries.slice(0, 12).map((entry) => <li key={entry.queue_position}><span>#{entry.queue_position}</span><code>{entry.masked_email}</code>{waitlistOfferActive && <b>~{WAITLIST_OFFER_DISCOUNT_PERCENT}% OFF</b>}</li>)}</ol>
        </div>
      )}
      {authOpen && (
        <AuthForm
          defaultMode="signin"
          onClose={() => setAuthOpen(false)}
          onSuccess={() => setAuthOpen(false)}
        />
      )}
    </div>
  );
}
