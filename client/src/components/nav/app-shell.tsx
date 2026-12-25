import type { ApplicationUser } from "@/lib/application-user";
import type { DisplayMode } from "@/hooks/use-display-mode";
import { AppBottomBar } from "@/components/nav/app-bottom-bar";
import { AppTopBar } from "@/components/nav/app-top-bar";

interface AppShellProps {
  displayMode: DisplayMode;
  user: ApplicationUser | null;
}

export function AppShell({ user, displayMode }: AppShellProps) {
  return displayMode === "pwa" ? (
    <AppBottomBar user={user} />
  ) : (
    <AppTopBar user={user} />
  );
}
