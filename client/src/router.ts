import { createRouter } from "@tanstack/react-router";
import { queryClient } from "@/lib/api/api";
import type { ApplicationUser } from "@/lib/application-user";
import { routeTree } from "@/routeTree.gen";

export function createAppRouter(user: ApplicationUser | null) {
  return createRouter({
    routeTree,
    context: { queryClient, user },
    defaultPreload: "intent",
    scrollRestoration: true,
    defaultStructuralSharing: true,
    defaultPreloadStaleTime: 0,
  });
}
