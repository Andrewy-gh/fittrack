import type { ApplicationUser } from "@/lib/application-user";
import { Link, useRouterState } from "@tanstack/react-router";
import { AccountSlot } from "@/components/nav/account-slot";
import { isActivePath } from "@/components/nav/use-active-path";
import { lazy, Suspense } from "react";
import { Menu } from "lucide-react";
import { ErrorBoundary } from "@/components/error-boundary";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useMediaQuery } from "@/hooks/use-media-query";
import { navItems } from "@/components/nav/nav-items";
import { cn } from "@/lib/utils";

const NavSideDrawer = lazy(async () => ({
  default: (await import("./nav-side-drawer")).NavSideDrawer,
}));

// The first mobile visit can load the drawer before the worker controls
// the page. The account menu primitives are already in the offline shell.
function NavigationMenu({ pathname }: { pathname: string }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Open navigation menu"
        className="grid size-9 place-items-center"
      >
        <Menu className="size-5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {navItems.map(({ to, label, search }) => (
          <DropdownMenuItem
            key={to}
            asChild
          >
            <Link
              to={to}
              search={search}
              aria-current={isActivePath(pathname, to) ? "page" : undefined}
            >
              {label}
            </Link>
          </DropdownMenuItem>
        ))}
        <DropdownMenuItem onSelect={() => window.location.reload()}>
          Reload page for the full menu
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

interface AppTopBarProps {
  user: ApplicationUser | null;
}

export function AppTopBar({ user }: AppTopBarProps) {
  const isMobile = useMediaQuery("(width < 48rem)");
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });

  return (
    <header
      className="flex flex-wrap items-center gap-3 border-b bg-background px-4 py-2"
      data-app-header
    >
      <Link
        to="/"
        className="text-base font-bold"
      >
        FitTrack
      </Link>

      <nav
        aria-label="Primary navigation"
        className="hidden flex-wrap items-center gap-1 md:flex"
      >
        {navItems.map(({ to, label, search }) => {
          const active = isActivePath(pathname, to);

          return (
            <Link
              key={to}
              to={to}
              search={search}
              aria-current={active ? "page" : undefined}
              className={cn(
                "rounded-md px-3 py-2 text-sm font-medium transition-colors",
                active
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {label}
            </Link>
          );
        })}
      </nav>

      <div className="ml-auto flex items-center gap-2">
        <div className="size-9 md:hidden">
          {isMobile && (
            <ErrorBoundary fallback={<NavigationMenu pathname={pathname} />}>
              <Suspense fallback={<Skeleton className="size-9" />}>
                <NavSideDrawer user={user} />
              </Suspense>
            </ErrorBoundary>
          )}
        </div>
        <AccountSlot user={user} />
      </div>
    </header>
  );
}
