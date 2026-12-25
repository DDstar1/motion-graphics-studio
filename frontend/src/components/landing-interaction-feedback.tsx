"use client";

import { useEffect } from "react";

const PENDING_CLASS = "landing-pending";

// Gives every landing-page link and button immediate visual feedback without
// changing the existing controls. Navigation keeps the indicator until the
// next page takes over; in-place buttons and hash links clear shortly after.
export default function LandingInteractionFeedback() {
  useEffect(() => {
    let current: HTMLElement | null = null;
    let clearTimer: number | null = null;

    const clear = () => {
      if (clearTimer !== null) window.clearTimeout(clearTimer);
      clearTimer = null;
      current?.classList.remove(PENDING_CLASS);
      current?.removeAttribute("aria-busy");
      current = null;
    };

    const onClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const control = target.closest<HTMLElement>("a, button");
      if (!control || control.matches(":disabled, [aria-disabled='true'], [data-loading-feedback='off']")) return;

      clear();
      current = control;
      control.classList.add(PENDING_CLASS);
      control.setAttribute("aria-busy", "true");

      const href = control instanceof HTMLAnchorElement ? control.getAttribute("href") : null;
      const staysOnPage = Boolean(href && (href.startsWith("#") || href.startsWith(`${window.location.pathname}#`)));
      clearTimer = window.setTimeout(clear, staysOnPage || !href ? 650 : 5000);
    };

    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("click", onClick, true);
      clear();
    };
  }, []);

  return null;
}
