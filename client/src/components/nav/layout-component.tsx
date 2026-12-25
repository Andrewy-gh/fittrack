import type { ApplicationUser } from "@/lib/application-user";
import { Outlet, useRouterState } from "@tanstack/react-router";
import { PwaInstallPrompt } from "@/components/pwa-install-prompt";
import { ChatDraftProvider } from "@/features/chat/utils/chat-draft-context";
import { useDisplayMode } from "@/hooks/use-display-mode";
import { cn } from "@/lib/utils";
import { AppShell } from "./app-shell";

type LayoutComponentProps = {
  readonly user: ApplicationUser | null;
};

/** Renders the shared authenticated application layout. */
export function LayoutComponent({ user }: LayoutComponentProps) {
  const displayMode = useDisplayMode();
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });

  return (
    <div
      className={cn(
        "has-[main[data-resumable]]:flex has-[main[data-resumable]]:h-dvh has-[main[data-resumable]]:flex-col",
        displayMode === "pwa" &&
          "pt-[env(safe-area-inset-top)] pb-[calc(5rem+env(safe-area-inset-bottom))]",
      )}
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-foreground focus:shadow-md focus:ring-2 focus:ring-ring"
      >
        Skip to main content
      </a>
      <AppShell
        user={user}
        displayMode={displayMode}
      />
      <PwaInstallPrompt
        displayMode={displayMode}
        pathname={pathname}
        user={user}
      />
      <ChatDraftProvider key={user?.id ?? "signed-out"}>
        <Outlet />
      </ChatDraftProvider>
    </div>
  );
}
