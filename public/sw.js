// Shows the notifications this site sends, also when the app is closed. It keeps no pages or data on the device.
self.addEventListener("push", (event) => {
  let n = {};
  try {
    n = event.data.json();
  } catch {
    /* an empty message still has to show something */
  }
  event.waitUntil(
    self.registration.showNotification(n.title || "DesGro Daily", {
      body: n.body || "",
      tag: n.tag || "dg",
      icon: "/icons/icon-192.png",
      badge: "/icons/badge-96.png",
      vibrate: [200, 100, 200],
      data: { url: n.url || "/" },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/", self.location.origin);
  event.waitUntil(
    (async () => {
      if (url.origin === self.location.origin) {
        const [open] = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
        if (open) return open.focus();
      }
      return self.clients.openWindow(url.href);
    })()
  );
});
