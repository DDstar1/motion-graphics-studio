"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, Copy, Gift } from "lucide-react";
import { REFERRAL_TARGET } from "@/lib/referrals";
import { isWaitlistOfferActive } from "@/lib/server/vast-pricing";
import { copyText, useReferral } from "@/lib/use-referral";

// Shows the signed-in account's referral link and progress toward the
// no-fee reward, which pricing applies server-side.
export default function ReferralPanel() {
  const referral = useReferral();
  const [copied, setCopied] = useState(false);
  const offerActive = isWaitlistOfferActive();

  if (!referral) return null;
  const { count, link } = referral;
  const unlocked = count >= REFERRAL_TARGET;

  async function copy() {
    if (!(await copyText(link))) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }

  return (
    <section className="referral-panel" aria-label="Invite friends">
      <div className="referral-heading">
        <Gift size={18} aria-hidden="true" />
        <strong>Invite friends</strong>
        <span>{Math.min(count, REFERRAL_TARGET)} of {REFERRAL_TARGET}</span>
      </div>
      <p className="small muted">
        {offerActive
          ? unlocked
            ? "Unlocked: your renders cost less until November 1."
            : `Bring ${REFERRAL_TARGET} friends who create an account with your link and your renders cost less until November 1.`
          : `${count} ${count === 1 ? "friend has" : "friends have"} created an account with your link.`}
      </p>
      <div className="referral-progress" aria-hidden="true">
        <span style={{ width: `${Math.min(count / REFERRAL_TARGET, 1) * 100}%` }} />
      </div>
      <div className="referral-link">
        <input readOnly value={link} aria-label="Your referral link" onFocus={(event) => event.currentTarget.select()} />
        <button type="button" className="button secondary" onClick={() => void copy()}>
          {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <Link href="/referrals" className="referral-page-link">See your referrals</Link>
    </section>
  );
}
