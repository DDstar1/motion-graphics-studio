"use client";

import mixpanel from "mixpanel-browser";

const token = process.env.NEXT_PUBLIC_MIXPANEL_TOKEN;
let initialized = false;

function ensureInit() {
  if (typeof window === "undefined" || !token || initialized) return;
  mixpanel.init(token, {
    debug: process.env.NODE_ENV !== "production",
    persistence: "localStorage",
    track_pageview: true,
    api_transport: "XHR",
  });
  initialized = true;
}

if (typeof window !== "undefined") ensureInit();

export function trackEvent(name: string, properties?: Record<string, unknown>) {
  if (!initialized) return;
  mixpanel.track(name, properties);
}

export function identifyUser(
  userId: string,
  properties?: { email?: string; name?: string; [key: string]: unknown },
) {
  if (!initialized) return;
  mixpanel.identify(userId);
  if (properties) mixpanel.people.set(properties);
}

export function resetUser() {
  if (!initialized) return;
  mixpanel.reset();
}
