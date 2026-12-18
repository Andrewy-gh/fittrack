import {
  Component,
  lazy,
  StrictMode,
  Suspense,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import ReactDOM from "react-dom/client";
import type { ApplicationUser } from "./lib/application-user";
import { bindReminderSession } from "./features/workouts/utils/workout-reminders";
import { ThemeProvider } from "./components/theme-provider.tsx";
import { getLocalDevRouteUser } from "./lib/local-dev-auth.ts";
import { createAppRouter } from "./router";
import {
  isStackAuthActivated,
  subscribeStackAuthActivation,
  stackConfig,
} from "./stack";
import { startWebVitalsReporting } from "./lib/web-vitals.ts";
import "./styles.css";

import { App } from "./app.tsx";

// Register the router instance for type safety
declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}

const StackSession = lazy(() => import("./stack-runtime"));

class SessionBoundary extends Component<
  { children: ReactNode; onFailure: () => void },
  { failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch() {
    this.props.onFailure();
  }

  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

function subscribeConnection(check: () => void) {
  window.addEventListener("online", check);
  window.addEventListener("offline", check);
  return () => {
    window.removeEventListener("online", check);
    window.removeEventListener("offline", check);
  };
}

function AppRoot() {
  const activated = useSyncExternalStore(
    subscribeStackAuthActivation,
    isStackAuthActivated,
  );
  // Stack owns this full-page exchange and redirects after writing its cookies.
  // Switching the session-keyed router mid-exchange would replay a consumed code.
  const callback = window.location.pathname === "/handler/oauth-callback";
  const active = activated && !callback;
  const online = useSyncExternalStore(
    subscribeConnection,
    () => navigator.onLine,
  );
  const [session, setSession] = useState<
    ApplicationUser | null | "pending" | "demo" | "failed"
  >(active ? "pending" : null);

  // The installed shell can be newer than the last auth chunk fetched on demand.
  // Offline, only local demo data is available. Never infer an account from a cookie.
  // Once the demo opens, keep its router mounted while reconnecting. Only
  // a validated change of principal should replace an open workout.
  if (session === "pending" && !online) setSession("demo");
  const failed = session === "failed";
  const verified = !callback && typeof session === "object";
  const user = verified
    ? (session ?? (stackConfig ? getLocalDevRouteUser() : null))
    : null;
  const offline = active && !online && !user;

  // The demo is a fallback, not a sign-out. Binding an anonymous reminder
  // session would retire the last account's push subscription.
  useEffect(() => {
    if (!verified) return undefined;
    return bindReminderSession(user?.id);
  }, [verified, user?.id]);

  return (
    <ThemeProvider>
      {active && !offline && !failed && (
        <SessionBoundary onFailure={() => setSession("failed")}>
          <Suspense fallback={null}>
            <StackSession onChange={setSession} />
          </Suspense>
        </SessionBoundary>
      )}
      {(offline || failed) && (
        <div
          role="status"
          className="p-3 text-center text-sm"
        >
          {offline
            ? "Offline. Showing demo data until you reconnect."
            : "Unable to verify your account. Showing demo data."}{" "}
          <button
            type="button"
            className="underline"
            onClick={() => window.location.reload()}
          >
            Reload
          </button>
        </div>
      )}
      {session === "pending" ? (
        <p
          role="status"
          className="p-6 text-center"
        >
          Loading sign-in…
        </p>
      ) : (
        <App user={user} />
      )}
    </ThemeProvider>
  );
}

// Render the app
const rootElement = document.getElementById("app");
if (rootElement && !rootElement.innerHTML) {
  const root = ReactDOM.createRoot(rootElement);

  root.render(
    <StrictMode>
      <AppRoot />
    </StrictMode>,
  );

  startWebVitalsReporting();
}
