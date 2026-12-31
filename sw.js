/* Notification receiver. Does not cache or access personal calendar data. */
self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
self.addEventListener("push", event => {
  // No personal event data is required in push payloads.
  let kind="reminder";try{if(event.data?.json()?.kind==="test")kind="test"}catch{}
  event.waitUntil(self.registration.showNotification("DigitalKontacts", {
    body: kind==="test"?"Server test alert — your device received a real push notification.":"You have an upcoming calendar reminder. Open DigitalKontacts to review.",
    icon: new URL("icon.svg", self.registration.scope).href,
    tag: kind==="test"?"dk-server-test":"dk-reminder"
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
