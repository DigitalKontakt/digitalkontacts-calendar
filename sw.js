/* Notification receiver. Does not cache or access personal calendar data. */
self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
self.addEventListener("push", event => {
  // No personal event data is required in push payloads.
  event.waitUntil(self.registration.showNotification("DigitalKontacts", {
    body: "You have an upcoming calendar reminder. Open DigitalKontacts to review.",
    icon: new URL("icon.svg", self.registration.scope).href,
    tag: "dk-reminder"
  }));
});
self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil((async () => {
    const scope = self.registration.scope;
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const current = windows.find(client => client.url.startsWith(scope));
    if (current) return current.focus();
    return self.clients.openWindow(scope);
  })());
});
