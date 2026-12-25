"use client";
import { createPortal } from "react-dom";
import { useEffect, useRef, useState } from "react";
import { Bell, BellRing, LoaderCircle, X } from "lucide-react";
import { deliverRenderAlert, renderAlert, renderAlertSettingKey, type NotifiableRender, type RenderAlert } from "@/lib/render-notifications";
import type { Project } from "@/lib/studio-model";

async function registration() {
  if (!("serviceWorker" in navigator)) return null;
  const registered = await navigator.serviceWorker.register("/render-notifications-sw.js", { scope: "/studio/", updateViaCache: "none" });
  if (registered.active) return registered;
  await new Promise<void>((resolve, reject) => {
    const worker = registered.installing ?? registered.waiting;
    const timeout = window.setTimeout(() => reject(new Error("Notification setup timed out.")), 10_000);
    function changed() {
      if (registered.active || worker?.state === "activated") { window.clearTimeout(timeout); worker?.removeEventListener("statechange", changed); resolve(); }
      else if (!worker || worker.state === "redundant") { window.clearTimeout(timeout); worker?.removeEventListener("statechange", changed); reject(new Error("Notification setup failed.")); }
    }
    worker?.addEventListener("statechange", changed); changed();
  });
  return registered;
}
export function RenderNotifications({ userId, projects, renders, controlTarget }: {
  userId: string; projects: Project[]; renders: Record<string, NotifiableRender>;
  controlTarget: HTMLElement | null;
}) {
  const [supported, setSupported] = useState<boolean | null>(null), [enabled, setEnabled] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission>("default");
  const [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const allowed = useRef(false), active = useRef(false), observed = useRef(new Set<string>());
  const worker = useRef<ServiceWorkerRegistration | null>(null);
  const setting = renderAlertSettingKey(userId);
  useEffect(() => {
    active.current = true;
    const capable = window.isSecureContext && typeof Notification !== "undefined" && typeof Notification.requestPermission === "function";
    queueMicrotask(() => {
      if (!active.current) return;
      setSupported(capable);
      if (!capable) return;
      setPermission(Notification.permission);
      try { const on = localStorage.getItem(setting) === "on" && Notification.permission === "granted"; allowed.current = on; setEnabled(on); } catch { /* Defaults off. */ }
    });
    function refresh() { if (capable) { setPermission(Notification.permission); if (Notification.permission !== "granted") { allowed.current = false; setEnabled(false); } } }
    function sync(event: StorageEvent) { if (capable && event.key === setting) { allowed.current = event.newValue === "on" && Notification.permission === "granted"; setEnabled(allowed.current); } }
    window.addEventListener("focus", refresh); window.addEventListener("storage", sync);
    return () => { active.current = false; allowed.current = false; window.removeEventListener("focus", refresh); window.removeEventListener("storage", sync); };
  }, [setting]);
  function save(on: boolean) {
    allowed.current = on; setEnabled(on);
    try { localStorage.setItem(setting, on ? "on" : "off"); } catch { /* The current session can still opt in. */ }
  }
  async function show(alert: RenderAlert) {
    if (!allowed.current || !active.current || Notification.permission !== "granted") return false;
    worker.current ??= await registration();
    // Recheck after asynchronous worker setup, including logout or disable.
    if (!allowed.current || !active.current || Notification.permission !== "granted") return false;
    const options = { body: alert.body, tag: `weavemotion:${userId}:${alert.tag}`, icon: "/brand/weavemotion-mark.png",
      data: { url: alert.url } };
    if (worker.current) {
      const notificationOptions = { ...options, renotify: true };
      await worker.current.showNotification(alert.title, notificationOptions);
    }
    else {
      const notification = new Notification(alert.title, options);
      notification.onclick = () => { notification.close(); window.focus(); window.location.assign(alert.url); };
    }
    return true;
  }
  useEffect(() => {
    if (!enabled || permission !== "granted") { observed.current.clear(); return; }
    let storage: Storage | undefined;
    try { storage = localStorage; } catch { /* Keep in-memory deduplication. */ }
    for (const project of projects) for (const clip of project.clips) {
      const render = renders[clip.id];
      if (!render?.jobId) continue;
      const terminal = ["completed", "failed", "cancelled"].includes(render.status);
      if (!terminal) observed.current.add(render.jobId);
      else if (!observed.current.has(render.jobId)) continue; // Never replay old failures/results on reload.
      const alert = renderAlert(project, clip, render);
      if (!alert) continue;
      void deliverRenderAlert(userId, alert, { storage, show,
        canShow: () => active.current && allowed.current && Notification.permission === "granted",
        withLock: navigator.locks ? async (name, task) => await navigator.locks.request(name, task) : undefined,
      }).catch(() => {
        if (!active.current) return;
        save(false); setMessage("Render alerts could not be shown. Enable them again to retry.");
      });
    }
    // show/save read current permission and refs; event identities deduplicate poll updates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, permission, projects, renders, userId]);
  async function toggle() {
    if (enabled) {
      save(false); setMessage("Render alerts are off.");
      try { for (const notification of await worker.current?.getNotifications() ?? []) if (notification.tag.startsWith(`weavemotion:${userId}:`)) notification.close(); } catch { /* No alert should block turning alerts off. */ }
      return;
    }
    if (!supported) { setMessage("This browser cannot show notifications here. Open Weavemotion directly in a supported browser."); return; }
    setBusy(true); setMessage("");
    try {
      // Permission must be requested directly from this user click.
      const granted = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
      if (!active.current) return;
      setPermission(granted);
      if (granted !== "granted") {
        setMessage(granted === "denied" ? "Notifications are blocked. Allow them in your browser’s site settings to enable render alerts." : "Notification permission was not granted. You can try again later.");
        return;
      }
      worker.current = await registration();
      if (!active.current) return;
      save(true); setMessage("Render alerts are on. Keep Weavemotion open; background tabs may be paused by your browser.");
    } catch { if (active.current) setMessage("Notifications could not be enabled in this browser. Try opening Weavemotion directly in a supported browser."); }
    finally { if (active.current) setBusy(false); }
  }
  const controls = <div className="render-alert-control">
    <button type="button" className={`render-alert-toggle${enabled && permission === "granted" ? " is-on" : ""}`}
      disabled={busy || supported === null} aria-pressed={enabled && permission === "granted"}
      aria-label={enabled ? "Disable render notifications" : "Enable render notifications"}
      title={enabled ? "Turn off browser render alerts" : "Get browser alerts when a render changes stage"} onClick={() => void toggle()}>
      {busy ? <LoaderCircle size={17} className="spin" /> : enabled && permission === "granted" ? <BellRing size={17} /> : <Bell size={17} />}
      <span>{enabled && permission === "granted" ? "Alerts on" : "Render alerts"}</span>
    </button>
    {message && <div className="render-alert-message" role="status"><span>{message}</span><button type="button" aria-label="Dismiss notification message" onClick={() => setMessage("")}><X size={15} /></button></div>}
  </div>;
  return controlTarget ? createPortal(controls, controlTarget) : null;
}
