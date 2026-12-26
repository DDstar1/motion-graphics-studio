"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronDown, CircleUserRound, Wand2 } from "lucide-react";
import LandingAuthButton from "./landing-auth-button";
import LandingInteractionFeedback from "./landing-interaction-feedback";
import styles from "@/app/landing.module.css";
import { useAccountIdentity } from "@/lib/use-signed-in";

export default function LandingNav() {
  const [accountOpen, setAccountOpen] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const { signedIn, initials } = useAccountIdentity();

  useEffect(() => {
    if (!accountOpen) return;
    const closeOnOutsidePress = (event: MouseEvent) => {
      if (!accountMenuRef.current?.contains(event.target as Node))
        setAccountOpen(false);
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
      <nav
        className={`${styles.nav} ${accountOpen ? styles.navMenuOpen : ""}`}
        aria-label="Main navigation"
      >
        <Link
          href="/"
          className={styles.brand}
          aria-label="Weavemotion home"
          data-loading-feedback="off"
        >
          <span className={styles.brandName}>
            Weave<span>motion</span>
          </span>
        </Link>

        <div className={styles.navActions}>
          <Link href="/#how-it-works">How it works</Link>
          <Link href="/guide">Prompt guide</Link>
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
            {signedIn && initials ? (
              <span className={styles.accountInitials} aria-hidden="true">
                {initials}
              </span>
            ) : (
              <CircleUserRound size={21} aria-hidden="true" />
            )}
            <ChevronDown
              className={styles.accountChevron}
              size={16}
              aria-hidden="true"
            />
          </button>
          {accountOpen && (
            <div
              className={styles.accountPopover}
              id="landing-account-menu"
              role="menu"
            >
              <div className={styles.mobileAccountLinks}>
                <Link
                  href="/#how-it-works"
                  role="menuitem"
                  onClick={() => setAccountOpen(false)}
                >
                  How it works
                </Link>
                <Link
                  href="/guide"
                  role="menuitem"
                  onClick={() => setAccountOpen(false)}
                >
                  Prompt guide
                </Link>
                <Link
                  href="/contact"
                  role="menuitem"
                  onClick={() => setAccountOpen(false)}
                >
                  Contact
                </Link>
              </div>
              {signedIn ? (
                <>
                  <div className={styles.accountStudioNav}>
                    <Link
                      href="/studio"
                      role="menuitem"
                      className={styles.accountMenuItem}
                      onClick={() => setAccountOpen(false)}
                    >
                      <Wand2 size={16} /> Motion Studio
                    </Link>
                  </div>
                  <LandingAuthButton
                    mode="signin"
                    logoutWhenSignedIn
                    className={`${styles.accountMenuItem} ${styles.accountMenuLogout}`}
                  >
                    Log out
                  </LandingAuthButton>
                </>
              ) : (
                <div className={styles.accountAuthRow}>
                  <LandingAuthButton
                    mode="signin"
                    hideWhenSignedIn
                    className={`${styles.accountMenuItem} ${styles.accountMenuGhost}`}
                  >
                    Sign in
                  </LandingAuthButton>
                  <LandingAuthButton
                    className={`${styles.accountMenuItem} ${styles.accountMenuPrimary}`}
                  >
                    Create account
                  </LandingAuthButton>
                </div>
              )}
            </div>
          )}
        </div>
      </nav>
    </>
  );
}
