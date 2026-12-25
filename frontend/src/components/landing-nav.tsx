"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { ChevronDown, CircleUserRound, Film, Sparkles, FileText } from "lucide-react";
import LandingAuthButton from "./landing-auth-button";
import LandingInteractionFeedback from "./landing-interaction-feedback";
import styles from "@/app/landing.module.css";
import { VIDEO_GENERATION_LAUNCH_AT } from "@/lib/generation-launch";
import { useAccountIdentity } from "@/lib/use-signed-in";

function formatCountdown(now: Date) {
  const remaining = Math.max(0, VIDEO_GENERATION_LAUNCH_AT.getTime() - now.getTime());
  if (!remaining) return "Now live";
  const totalMinutes = Math.floor(remaining / 60_000);
  const days = Math.floor(totalMinutes / 1_440);
  const hours = Math.floor((totalMinutes % 1_440) / 60);
  const minutes = totalMinutes % 60;
  return `Launches in ${days}d ${hours}h ${minutes}m`;
}

export default function LandingNav({ paidGeneration = false }: { paidGeneration?: boolean }) {
  const [accountOpen, setAccountOpen] = useState(false);
  const [countdown, setCountdown] = useState("Launching November 6");
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const { signedIn, initials } = useAccountIdentity();


  useEffect(() => {
    const updateCountdown = () => setCountdown(formatCountdown(new Date()));
    updateCountdown();
    const timer = window.setInterval(updateCountdown, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!accountOpen) return;
    const closeOnOutsidePress = (event: MouseEvent) => {
      if (!accountMenuRef.current?.contains(event.target as Node)) setAccountOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setAccountOpen(false);
    };
    document.addEventListener("mousedown", closeOnOutsidePress);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeOnOutsidePress);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [accountOpen]);

  return (
    <>
      <LandingInteractionFeedback />
      {accountOpen && (
        <button
          type="button"
          className={styles.mobileMenuBackdrop}
          aria-label="Close account menu"
          onClick={() => setAccountOpen(false)}
        />
      )}
      <nav className={`${styles.nav} ${accountOpen ? styles.navMenuOpen : ""}`} aria-label="Main navigation">
        <Link href="/" className={styles.brand} aria-label="ClipWeave home" data-loading-feedback="off">
          <Image className={styles.brandMark} src="/brand/clipweave-mark.png" alt="" width={34} height={34} priority />
          <span className={styles.brandName}>Clip<span>Weave</span></span>
        </Link>

        <span className={styles.mobileLaunchDate} aria-label="Launches November 6">Nov 6 launch</span>
        <p className={styles.launchCountdown} aria-label={`ClipWeave launch countdown: ${countdown}`}>{countdown}</p>

        <div className={styles.navActions}>
          <Link href="/#how-it-works">How it works</Link>
          <Link href="/guide">Guide</Link>
          {!signedIn && <Link href="/#waitlist">{paidGeneration ? "Join waitlist" : "Get started"}</Link>}
          <Link href="/contact">Contact</Link>
        </div>

        <div className={styles.accountMenu} ref={accountMenuRef}>
          <button
            type="button"
            data-loading-feedback="off"
            className={styles.accountTrigger}
            aria-label="Open account menu"
            aria-expanded={accountOpen}
            aria-controls="landing-account-menu"
            onClick={() => setAccountOpen((value) => !value)}
          >
            {signedIn && initials ? <span className={styles.accountInitials} aria-hidden="true">{initials}</span> : <CircleUserRound size={21} aria-hidden="true" />}
            <ChevronDown className={styles.accountChevron} size={16} aria-hidden="true" />
          </button>
          {accountOpen && (
            <div className={styles.accountPopover} id="landing-account-menu" role="menu">
              <div className={styles.mobileAccountLinks}>
                <Link href="/#how-it-works" role="menuitem" onClick={() => setAccountOpen(false)}>How it works</Link>
                <Link href="/guide" role="menuitem" onClick={() => setAccountOpen(false)}>Guide</Link>
                {!signedIn && <Link href="/#waitlist" role="menuitem" onClick={() => setAccountOpen(false)}>{paidGeneration ? "Join waitlist" : "Get started"}</Link>}
                <Link href="/contact" role="menuitem" onClick={() => setAccountOpen(false)}>Contact</Link>
              </div>
              {signedIn !== false && <Link href="/referrals" role="menuitem" className={styles.accountMenuItem}>Referrals</Link>}
              {signedIn ? (
                <>
                  <div className={styles.accountStudioNav}>
                    <a href="/studio" role="menuitem" className={styles.accountMenuItem} onClick={() => setAccountOpen(false)}><Film size={16} /> Create Stories</a>
                    <a href="/studio/video-enhance" role="menuitem" className={styles.accountMenuItem} onClick={() => setAccountOpen(false)}><Sparkles size={16} /> Enhance Videos</a>
                    <a href="/studio/describe" role="menuitem" className={styles.accountMenuItem} onClick={() => setAccountOpen(false)}><FileText size={16} /> Describe Videos</a>
                  </div>
                  <LandingAuthButton mode="signin" logoutWhenSignedIn className={`${styles.accountMenuItem} ${styles.accountMenuLogout}`}>Log out</LandingAuthButton>
                </>
              ) : (
                <div className={styles.accountAuthRow}>
                  <LandingAuthButton mode="signin" hideWhenSignedIn className={`${styles.accountMenuItem} ${styles.accountMenuGhost}`}>Sign in</LandingAuthButton>
                  <LandingAuthButton className={`${styles.accountMenuItem} ${styles.accountMenuPrimary}`}>Create account</LandingAuthButton>
                </div>
              )}
            </div>
          )}
        </div>
      </nav>
    </>
  );
}
