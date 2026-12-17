/**
 * Warranty alerts in the service worker (loaded by the generated one, see vite.config.ts).
 * The server sends data only: { data: { title, body, url, lang, dir } }. Browsers require a visible notification for every push.
 */
self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data.json().data ?? {}; } catch { /* unreadable: the generic text below is shown */ }
  event.waitUntil(self.registration.showNotification(data.title || "ShelvX", {
    body: data.body || "", dir: data.dir || "auto", lang: data.lang || "", icon: "/icons/icon-192.png", data: { url: data.url || "/warranty" },
  }));
});

/** Opens the alert's page. A window that shows something else is left alone: it may hold a form being filled in. */
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const target = new URL(event.notification.data?.url ?? "/", self.location.origin);
    const url = target.origin === self.location.origin ? target.href : self.location.origin;
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const open = windows.find((w) => w.url === url);
    return open ? open.focus() : self.clients.openWindow(url);
  })());
});
