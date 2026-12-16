import {
  StackClientApp as StackClientAppCtor,
  StackHandler,
  StackProvider,
  StackTheme,
  useUser,
  type StackClientApp,
} from "@stackframe/react";
import { useNavigate } from "@tanstack/react-router";
import { App } from "./app";
import { ThemeProvider } from "./components/theme-provider";
import { getLocalDevRouteUser } from "./lib/local-dev-auth";
import { stackConfig } from "./stack";

export const app: StackClientApp<true, string> | null = (() => {
  if (!stackConfig) return null;
  try {
    return new StackClientAppCtor({
      ...stackConfig,
      tokenStore: "cookie",
      redirectMethod: {
        useNavigate: () => {
          const navigate = useNavigate();
          return (to: string) => {
            navigate({ to });
          };
        },
      },
    });
  } catch {
    // Missing/invalid Stack Auth config should not take down demo mode.
    console.error(
      "Failed to initialize Stack Auth client; falling back to demo mode.",
    );
    return null;
  }
})();

function AppWithStack() {
  const user = useUser() ?? getLocalDevRouteUser();
  return <App user={user} />;
}

export default function StackAppShell() {
  if (!app) {
    return (
      <ThemeProvider>
        <App user={null} />
      </ThemeProvider>
    );
  }

  return (
    <StackProvider app={app}>
      <StackTheme>
        <ThemeProvider>
          <AppWithStack />
        </ThemeProvider>
      </StackTheme>
    </StackProvider>
  );
}

export function StackRouteHandler({ location }: { location: string }) {
  if (!app) {
    return (
      <div className="p-6">
        <h1 className="text-lg font-semibold">Auth Not Configured</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Stack Auth is not configured in this environment.
        </p>
      </div>
    );
  }

  return (
    <StackHandler
      app={app}
      location={location}
      fullPage
    />
  );
}
