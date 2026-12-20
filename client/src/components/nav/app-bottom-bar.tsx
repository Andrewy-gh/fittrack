import { useEffect, useState } from "react";
import type { ApplicationUser } from "@/lib/application-user";
import { Link, useRouterState } from "@tanstack/react-router";
import { AccountSlot } from "@/components/nav/account-slot";
import { isActivePath } from "@/components/nav/use-active-path";
import { navItems } from "@/components/nav/nav-items";
import { useOnscreenKeyboard } from "@/components/nav/use-onscreen-keyboard";
import { cn } from "@/lib/utils";

interface AppBottomBarProps {
  user: ApplicationUser | null;
}

/** Renders standalone navigation at the bottom, or in page flow while typing. */
export function AppBottomBar({ user }: AppBottomBarProps) {
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });

  const [compact, setCompact] = useState(false);
  const keyboardVisible = useOnscreenKeyboard();

  useEffect(() => {
    // Clamp Safari's elastic overscroll so bouncing at either edge does not
    // look like a change in the user's scroll direction.
    const scrollPosition = (element: Element) =>
      Math.max(
        0,
        Math.min(
          element.scrollTop,
          element.scrollHeight - element.clientHeight,
        ),
      );
    const root = document.scrollingElement ?? document.documentElement;
    let previousY = scrollPosition(root);
    setCompact(previousY > 0);

    const update = (event: Event) => {
      const target = event.target === document ? root : event.target;
      if (
        !(target instanceof Element) ||
        (target !== root && !target.hasAttribute("data-page-scroll"))
      )
        return;
      const y = scrollPosition(target);
      if (y !== previousY || y === 0) {
        setCompact(y > previousY);
      }
      previousY = y;
    };
    window.addEventListener("scroll", update, { passive: true, capture: true });
    return () => window.removeEventListener("scroll", update, true);
  }, [pathname]);

  return (
    <nav
      aria-label="PWA navigation"
      className={
        keyboardVisible
          ? "border-b bg-background pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]"
          : "pointer-events-none fixed inset-x-0 bottom-0 z-50 px-4"
      }
      data-app-bottom-bar={keyboardVisible ? undefined : true}
      style={
        keyboardVisible
          ? undefined
          : { paddingBottom: "calc(env(safe-area-inset-bottom) + 0.75rem)" }
      }
    >
      <div
        className={cn(
          "mx-auto flex max-w-md items-center",
          keyboardVisible
            ? "px-2 py-1"
            : "pointer-events-auto gap-1 rounded-full border bg-background px-1 shadow-lg transition-[width,padding] duration-300 ease-out motion-reduce:transition-none",
          !keyboardVisible && (compact ? "w-[84%] py-1" : "w-full py-1.5"),
        )}
      >
        {navItems.map(({ to, label, icon: Icon, search }) => {
          const active = isActivePath(pathname, to);

          return (
            <Link
              key={to}
              to={to}
              search={search}
              aria-current={active ? "page" : undefined}
              aria-label={label}
              title={label}
              className={cn(
                "flex min-h-11 min-w-11 flex-1 items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                keyboardVisible
                  ? "h-11 border-b-2 border-transparent focus-visible:ring-inset"
                  : "rounded-full transition-[height,background-color,color] duration-300 ease-out motion-reduce:transition-none focus-visible:ring-offset-2",
                !keyboardVisible && (compact ? "h-11" : "h-12"),
                active
                  ? keyboardVisible
                    ? "border-primary text-primary dark:border-brand-accent dark:text-brand-accent"
                    : "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              <Icon className="h-5 w-5" />
              <span className="sr-only">{label}</span>
            </Link>
          );
        })}

        <div
          className={cn(
            "flex min-h-11 min-w-11 flex-1 items-center justify-center transition-[height] duration-300 ease-out motion-reduce:transition-none [&_button]:min-h-11 [&_button]:min-w-11 [&_button]:flex [&_button]:items-center [&_button]:justify-center",
            compact || keyboardVisible ? "h-11" : "h-12",
          )}
        >
          <AccountSlot user={user} />
        </div>
      </div>
    </nav>
  );
}
