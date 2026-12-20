import type { ApplicationUser } from "@/lib/application-user";
import { Link, useRouterState } from "@tanstack/react-router";
import { AccountSlot } from "@/components/nav/account-slot";
import { isActivePath } from "@/components/nav/use-active-path";
import { useEffect, useState } from "react";
import { Menu } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useMediaQuery } from "@/hooks/use-media-query";
import { navItems } from "@/components/nav/nav-items";
import { cn } from "@/lib/utils";

type DrawerModule = typeof import("./nav-side-drawer");

function MobileNavigation({
  pathname,
  user,
}: AppTopBarProps & { pathname: string }) {
  const [drawer, setDrawer] = useState<DrawerModule | "failed" | null>(null);
  const [menuActive, setMenuActive] = useState(false);
  const [triggerFocused, setTriggerFocused] = useState(false);

  useEffect(() => {
    void import("./nav-side-drawer").then(setDrawer, () => setDrawer("failed"));
  }, []);

  // Don't replace a focused trigger or an open menu during the upgrade.
  // Keep the trigger mounted through Radix's close and focus restoration.
  if (drawer && drawer !== "failed" && !menuActive && !triggerFocused) {
    return <drawer.NavSideDrawer user={user} />;
  }

  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (open) setMenuActive(true);
      }}
    >
      <DropdownMenuTrigger
        onFocus={() => setTriggerFocused(true)}
        onBlur={() => setTriggerFocused(false)}
        aria-label="Open navigation menu"
        className="grid size-9 place-items-center"
      >
        <Menu className="size-5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={() => setMenuActive(false)}
      >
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
        {drawer === "failed" && (
          <DropdownMenuItem onSelect={() => window.location.reload()}>
            Reload page for the full menu
          </DropdownMenuItem>
        )}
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
    <header className="flex flex-wrap items-center gap-3 border-b bg-background px-4 py-2">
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
            <MobileNavigation
              pathname={pathname}
              user={user}
            />
          )}
        </div>
        <AccountSlot user={user} />
      </div>
    </header>
  );
}
