import {
  Component,
  lazy,
  StrictMode,
  Suspense,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import ReactDOM from "react-dom/client";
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

const LazyStackAppShell = lazy(() => import("./stack-runtime"));

class StackShellErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center p-6">
          <div className="w-full max-w-md space-y-4 rounded-lg border bg-background p-6 shadow-sm">
            <h1 className="text-xl font-semibold">Unable to load sign-in</h1>
            <p className="text-sm text-muted-foreground">
              We couldn&apos;t load authentication right now. Check your
              connection and try again.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"
            >
              Reload
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

function AppRoot() {
  const stackActive = useSyncExternalStore(
    subscribeStackAuthActivation,
    isStackAuthActivated,
  );

  if (stackActive) {
    return (
      <StackShellErrorBoundary>
        <Suspense fallback={null}>
          <LazyStackAppShell />
        </Suspense>
      </StackShellErrorBoundary>
    );
  }

  return (
    <ThemeProvider>
      <App user={stackConfig ? getLocalDevRouteUser() : null} />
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
