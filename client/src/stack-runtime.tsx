import {
  StackClientApp as StackClientAppCtor,
  StackHandler,
  StackProvider,
  StackTheme,
  type StackClientApp,
} from "@stackframe/react";
import { useNavigate } from "@tanstack/react-router";
import { useLayoutEffect } from "react";
import type { ApplicationUser } from "./lib/application-user";
import { stackConfig, watchStackOAuthCallbackExit } from "./stack";

// The facade and handler guard missing config before importing this module.
// A failed constructor follows the same recovery path as a failed import.
if (!stackConfig) throw new Error("Auth is not configured");

export const app: StackClientApp<true, string> = new StackClientAppCtor({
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

// Keep the SDK subscription beside the router. A cookie is a reason to
// check a session, not a reason to replace a mounted guest application.
export default function StackSession({
  onChange,
}: {
  onChange: (user: ApplicationUser | null | "pending") => void;
}) {
  const user = app.useUser();
  useLayoutEffect(() => {
    onChange(user);
    // React disconnects layout effects if the SDK suspends on a new session.
    // Never leave a previous account visible while the next one is validated.
    if (!user) return undefined;
    return () => onChange("pending");
  }, [user, onChange]);
  return null;
}

/** Render a Stack handler without taking over its redirects. */
export function StackRouteHandler({ location }: { location: string }) {
  useLayoutEffect(() => {
    if (location !== "/handler/oauth-callback") return;
    // Stack saves the cookies before starting its full-page redirect.
    return watchStackOAuthCallbackExit();
  }, [location]);

  return (
    <StackProvider app={app}>
      <StackTheme>
        <StackHandler
          app={app}
          location={location}
          fullPage
        />
      </StackTheme>
    </StackProvider>
  );
}
