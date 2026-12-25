"use client";

import { useEffect, useState } from "react";
import { newerVersionLive, reloadIsSafe, VERSION_CHECK_MS } from "@/lib/version-reload";

async function liveRevision(): Promise<string | null> {
  try {
    const response = await fetch("/api/healthz", { cache: "no-store" });
    if (!response.ok) return null;
    const body = await response.json();
    return typeof body.revision === "string" ? body.revision : null;
  } catch {
    return null;
  }
}

/** Counts uploads and saves still sending, so a reload never cuts one off. */
function trackPendingWrites() {
  const state = { pending: 0 };
  const originalFetch = window.fetch;
  window.fetch = async (input, init) => {
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    if (method === "GET" || method === "HEAD") return originalFetch(input, init);
    state.pending += 1;
    try { return await originalFetch(input, init); } finally { state.pending -= 1; }
  };
  const originalSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (body) {
    state.pending += 1;
    this.addEventListener("loadend", () => { state.pending -= 1; }, { once: true });
    return originalSend.call(this, body);
  };
  return { state, restore() { window.fetch = originalFetch; XMLHttpRequest.prototype.send = originalSend; } };
}

function typing() {
  const element = document.activeElement as HTMLElement | null;
  if (!element) return false;
  if (element.isContentEditable) return true;
  if (element instanceof HTMLTextAreaElement) return true;
  return element instanceof HTMLInputElement && !["button", "checkbox", "radio", "range", "submit", "reset", "file", "color"].includes(element.type);
}

/**
 * Reloads an open page after a new deploy so customers do not keep running old
 * code (2026-12-18). The page records the revision it loaded with and compares it
 * with /api/healthz every two minutes and whenever the tab becomes visible.
 */
export default function VersionReloader() {
  const [updated, setUpdated] = useState(false);
  useEffect(() => {
    let loaded: string | null = null;
    let stale = false;
    let lastActivity = Date.now();
    const writes = trackPendingWrites();
    const activity = () => { lastActivity = Date.now(); };
    const tryReload = () => {
      if (stale && reloadIsSafe({ hidden: document.hidden, idleMs: Date.now() - lastActivity, typing: typing(), pendingWrites: writes.state.pending }))
        window.location.reload();
    };
    const check = async () => {
      const live = await liveRevision();
      if (!loaded) { loaded = live; return; }
      if (newerVersionLive(loaded, live)) { stale = true; setUpdated(true); }
      tryReload();
    };
    const visibility = () => { if (document.visibilityState === "visible") void check(); else tryReload(); };
    void check();
    const checkTimer = setInterval(() => void check(), VERSION_CHECK_MS);
    const reloadTimer = setInterval(tryReload, 15_000);
    for (const event of ["pointerdown", "keydown", "wheel", "touchstart"]) window.addEventListener(event, activity, { passive: true });
    document.addEventListener("visibilitychange", visibility);
    return () => {
      clearInterval(checkTimer); clearInterval(reloadTimer);
      for (const event of ["pointerdown", "keydown", "wheel", "touchstart"]) window.removeEventListener(event, activity);
      document.removeEventListener("visibilitychange", visibility);
      writes.restore();
    };
  }, []);
  if (!updated) return null;
  return (
    <div className="version-reload-banner" role="status">
      Weavemotion was updated.
      <button type="button" className="button secondary" onClick={() => window.location.reload()}>Reload</button>
    </div>
  );
}
