// Display/click handling only: no fetch interception, offline cache or push subscription.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
self.addEventListener("notificationclick", event => {
  event.notification.close();
  const path = event.notification.data?.url;
  if (typeof path !== "string" || !/^\/studio\/projects\/[a-f0-9-]{36}\?tab=clips$/i.test(path)) return;
  const target = new URL(path, self.location.origin);
  if (target.origin !== self.location.origin) return;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const current = windows.find(client => new URL(client.url).origin === target.origin && new URL(client.url).pathname.startsWith("/studio"));
    if (current) { await current.navigate(target.href); await current.focus(); }
    else await self.clients.openWindow(target.href);
  })());
});
