import { createFileRoute, redirect, useLocation } from "@tanstack/react-router";
import { StackHandler } from "@stackframe/react";
import { stackClientApp } from "@/stack";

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
  return (
    <StackHandler
      app={stackClientApp}
      location={location.pathname}
      fullPage
    />
  );
}
