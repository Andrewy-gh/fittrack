// Loaded by the generated Workbox service worker. Keep workout details off
// the lock screen. Safari requires a visible notification for every push.
self.addEventListener("push", (event) => {
  let carry = false;
  try {
    carry = event.data?.json()?.kind === "carry";
  } catch {
    // A malformed message still needs a visible, generic notification.
  }
  event.waitUntil(
    self.registration.showNotification("FitTrack", {
      body: carry ? "Carry target reached" : "Rest complete",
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
