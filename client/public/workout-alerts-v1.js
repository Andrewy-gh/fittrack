// Loaded by the generated Workbox service worker. Keep workout details off
// the lock screen. Safari requires a visible notification for every push.
self.addEventListener("message", (event) => {
  if (event.data === "fittrack:timer-ready")
    event.ports[0]?.postMessage("ready");
});

// A previous account may have signed out offline. Never reveal the kind of
// activity or its owner, even if the subscription could not be revoked.
self.addEventListener("push", (event) => {
  event.waitUntil(
    self.registration.showNotification("FitTrack", {
      body: "Open FitTrack",
      icon: "/logo192.png",
      tag: "workout-timer",
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  if (event.notification.tag !== "workout-timer") return;
  event.notification.close();
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((windows) => {
        const workout = windows.find(
          (client) => new URL(client.url).pathname === "/workouts/new",
        );
        return workout
          ? workout.focus()
          : self.clients.openWindow("/workouts/new");
      }),
  );
});
