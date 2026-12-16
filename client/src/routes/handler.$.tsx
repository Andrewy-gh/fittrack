import { createFileRoute, redirect, useLocation } from "@tanstack/react-router";
import { lazy, Suspense, useEffect } from "react";
import {
  activateStackAuth,
  isStackAuthActivated,
  stackClientApp,
} from "@/stack";

const LazyStackRouteHandler = lazy(() =>
  import("@/stack-runtime").then((runtime) => ({
    default: runtime.StackRouteHandler,
  })),
);

export const Route = createFileRoute("/handler/$")({
  // Older installed workers already fetch /handler/ from the network.
  // Continue inside the fresh app so a cached shell cannot intercept consent.
  beforeLoad: ({ location }) => {
    if (location.pathname === "/handler/fittrack/consent") {
      const mcp = new URLSearchParams(location.searchStr).get("mcp");
      throw redirect({
        to: "/settings/assistants",
        search: { mcp: mcp ?? undefined },
        replace: true,
      });
    }
  },
  component: RouteComponent,
});

function RouteComponent() {
  const location = useLocation();
  const activated = isStackAuthActivated();

  useEffect(() => {
    if (stackClientApp && !activated) {
      activateStackAuth();
    }
  }, [activated]);

  if (!stackClientApp) {
    return (
      <div className="p-6">
        <h1 className="text-lg font-semibold">Auth Not Configured</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Stack Auth is not configured in this environment.
        </p>
      </div>
    );
  }

  if (!activated) {
    return null;
  }

  return (
    <Suspense fallback={null}>
      <LazyStackRouteHandler location={location.pathname} />
    </Suspense>
  );
}
