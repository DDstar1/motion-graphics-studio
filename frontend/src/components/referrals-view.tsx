"use client";

import { useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { Check, Copy, MessageCircle, Share2, UserRound } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { REFERRAL_TARGET } from "@/lib/referrals";
import { isWaitlistOfferActive } from "@/lib/server/vast-pricing";
import { copyText, useReferral } from "@/lib/use-referral";
import type { LandingPriceCopy } from "@/lib/landing-pricing";
import { AuthForm } from "./studio-forms";
import PriceCompare from "./price-compare";
import StatusTemplates from "./status-templates";
import styles from "@/app/referrals/referrals.module.css";

type ReferredAccount = { first_name: string | null; masked_email: string; joined_at: string };

const SHARE_MESSAGE = "I'm using Weavemotion to turn stories into short films. Create your account with my link:";

const formatDate = (value: string) =>
  new Date(value).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

export default function ReferralsView({ prices }: { prices: LandingPriceCopy }) {
  const referral = useReferral();
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(!supabase);
  const [authOpen, setAuthOpen] = useState(false);
  const [people, setPeople] = useState<ReferredAccount[] | null>(null);
  const [copied, setCopied] = useState(false);
  const offerActive = isWaitlistOfferActive();

  useEffect(() => {
    if (!supabase) return;
    const client = supabase;
    let active = true;
    async function load(session: boolean) {
      if (!session) {
        if (active) setPeople(null);
        return;
      }
      const { data } = await client.rpc("comfyTR_my_referred_accounts");
      if (active) setPeople(Array.isArray(data) ? (data as ReferredAccount[]) : []);
    }
    void client.auth.getSession().then(({ data }) => {
      if (!active) return;
      setUser(data.session?.user ?? null);
      setAuthReady(true);
      void load(Boolean(data.session));
    });
    const { data } = client.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      setUser(session?.user ?? null);
      setAuthReady(true);
      if (event === "SIGNED_IN" || event === "SIGNED_OUT") void load(Boolean(session));
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  if (!authReady) return <section className={styles.content} aria-busy="true" />;

  if (!user) {
    return (
      <section className={styles.content}>
        <div className={styles.intro}>
          <p className={styles.label}>Referrals</p>
          <h1>Invite friends to Weavemotion.</h1>
          <p>
            Sign in to get your referral link and see who joined with it.
            {offerActive && ` When ${REFERRAL_TARGET} friends create an account with your link, your renders cost less until November 1.`}
          </p>
          {offerActive && <PriceCompare prices={prices} className={styles.prices} />}
          <button type="button" className={styles.primaryAction} onClick={() => setAuthOpen(true)}>Sign in</button>
        </div>
        {authOpen && <AuthForm defaultMode="signin" onClose={() => setAuthOpen(false)} onSuccess={() => setAuthOpen(false)} />}
      </section>
    );
  }

  const count = referral?.count ?? 0;
  const remaining = Math.max(REFERRAL_TARGET - count, 0);
  const unlocked = count >= REFERRAL_TARGET;
  const link = referral?.link ?? "";

  async function copy() {
    if (!link || !(await copyText(link))) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }

  const shareText = `${SHARE_MESSAGE} ${link}`;

  return (
    <section className={styles.content}>
      <div className={styles.intro}>
        <p className={styles.label}>Referrals</p>
        <h1>Invite friends to Weavemotion.</h1>
        <p>
          {offerActive
            ? `When ${REFERRAL_TARGET} friends create an account with your link, your renders cost less until November 1.`
            : "Share your link and see who joined Weavemotion with it."}
        </p>
        {offerActive && <PriceCompare prices={prices} className={styles.prices} />}
      </div>

      <div className={styles.panel}>
        <h2>Your link</h2>
        <div className={styles.linkRow}>
          <input readOnly value={link || "Loading…"} aria-label="Your referral link" onFocus={(event) => event.currentTarget.select()} />
          <button type="button" className={styles.copyButton} disabled={!link} onClick={() => void copy()}>
            {copied ? <Check size={16} /> : <Copy size={16} />} {copied ? "Copied" : "Copy"}
          </button>
        </div>
        <div className={styles.shareRow}>
          <a className={styles.shareButton} aria-disabled={!link} href={`https://wa.me/?text=${encodeURIComponent(shareText)}`} target="_blank" rel="noreferrer">
            <MessageCircle size={16} /> Share on WhatsApp
          </a>
          <a className={styles.shareButton} aria-disabled={!link} href={`https://x.com/intent/post?text=${encodeURIComponent(SHARE_MESSAGE)}&url=${encodeURIComponent(link)}`} target="_blank" rel="noreferrer">
            <Share2 size={16} /> Share on X
          </a>
        </div>
      </div>

      <div className={styles.panel}>
        <div className={styles.progressHeading}>
          <h2>Your progress</h2>
          <strong>{Math.min(count, REFERRAL_TARGET)} of {REFERRAL_TARGET}</strong>
        </div>
        <div className={styles.progress} role="progressbar" aria-valuemin={0} aria-valuemax={REFERRAL_TARGET} aria-valuenow={Math.min(count, REFERRAL_TARGET)} aria-label="Friends who joined">
          <span style={{ width: `${Math.min(count / REFERRAL_TARGET, 1) * 100}%` }} />
        </div>
        <p className={styles.progressNote}>
          {!offerActive
            ? `${count} ${count === 1 ? "friend has" : "friends have"} joined with your link.`
            : unlocked
              ? `Unlocked: your renders cost ${prices.standardClipPrice} per standard clip.`
              : `${remaining} more ${remaining === 1 ? "friend" : "friends"} to unlock the referral reward.`}
        </p>
      </div>

      <div className={styles.panel}>
        <h2>People who joined with your link</h2>
        {people === null ? (
          <p className={styles.empty}>Loading…</p>
        ) : people.length === 0 ? (
          <p className={styles.empty}>No one yet. Share your link to get started.</p>
        ) : (
          <ul className={styles.people}>
            {people.map((person) => (
              <li key={`${person.masked_email}-${person.joined_at}`}>
                <span className={styles.avatar} aria-hidden="true"><UserRound size={16} /></span>
                <span className={styles.person}>
                  <strong>{person.first_name ?? person.masked_email}</strong>
                  {person.first_name && <small>{person.masked_email}</small>}
                </span>
                <time dateTime={person.joined_at}>{formatDate(person.joined_at)}</time>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className={styles.rules}>
        <h2>How it works</h2>
        <ul>
          <li>A friend counts when they create a new Weavemotion account after opening your link.</li>
          <li>Accounts that already existed, and your own account, don&apos;t count.</li>
          <li>Each friend counts once, for the first link they used.</li>
          <li>Only a first name and a masked email are shown here, never a full email.</li>
        </ul>
      </div>

      {link && <StatusTemplates link={link} prices={prices} />}
    </section>
  );
}
