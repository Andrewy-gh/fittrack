import {
  Component,
  lazy,
  StrictMode,
  Suspense,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import ReactDOM from "react-dom/client";
import type { ApplicationUser } from "./lib/application-user";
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
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onFailure();
  }

  render() {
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
  const active =
    activated && window.location.pathname !== "/handler/oauth-callback";
  const online = useSyncExternalStore(
    subscribeConnection,
    () => navigator.onLine,
  );
  const [session, setSession] = useState<
    ApplicationUser | null | "pending" | "failed"
  >(active && online ? "pending" : null);

  // The installed shell can be newer than the last auth chunk fetched on demand.
  // Offline, only local demo data is available. Never infer an account from a cookie.
  const offline =
    active && !online && (session === null || session === "pending");
  const failed = session === "failed";
  const user = typeof session === "object" ? session : null;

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
      {session === "pending" && !offline ? (
        <p
          role="status"
          className="p-6 text-center"
        >
          Loading sign-in…
        </p>
      ) : (
        <App user={user ?? (stackConfig ? getLocalDevRouteUser() : null)} />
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
