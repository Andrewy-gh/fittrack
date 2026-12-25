import { getDisplayMode } from "@/hooks/use-display-mode";
import { createFileRoute, redirect } from "@tanstack/react-router";
import type { ApplicationUser } from "@/lib/application-user";
import { HomePage } from "@/features/home/pages/home-page";

export const Route = createFileRoute("/")({
  beforeLoad: redirectPwaSignedInUser,
  component: RouteComponent,
});

export function redirectPwaSignedInUser({
  context,
}: {
  context: { user: ApplicationUser | null };
}) {
  if (getDisplayMode() === "pwa" && context.user) {
    throw redirect({ to: "/workouts" });
  }
}

function RouteComponent() {
  const { user } = Route.useRouteContext();

  return <HomePage user={user} />;
}
