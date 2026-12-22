import { useMatches, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";

const DEFAULT_TITLE = "FitTrack - track your workouts";

declare module "@tanstack/react-router" {
  interface StaticDataRouteOption {
    /** Page name shown before "FitTrack" in the browser title. */
    title?: string;
  }
}

const pageHeading = () => document.querySelector<HTMLElement>("main h1");

/** Returns false until the new page has rendered a heading to focus. */
function focusPageHeading(previous: HTMLElement | null): boolean {
  const active = document.activeElement;
  // Leave focus alone when the page chose a target or the control still exists.
  if (active && active !== document.body) return true;
  const heading = pageHeading();
  if (!heading || heading === previous) return false;
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
  return true;
}

/** Names each page and recovers focus when navigation removes the focused link. */
export function RouteAnnouncer() {
  const router = useRouter();
  const title = useMatches({
    select: (matches) =>
      matches.flatMap((match) => match.staticData.title ?? []).at(-1),
  });

  useEffect(() => {
    document.title = title ? `${title} | FitTrack` : DEFAULT_TITLE;
  }, [title]);

  useEffect(() => {
    let previous: HTMLElement | null = null;
    let pending: AbortController | undefined;
    const unsubscribeNavigate = router.subscribe("onBeforeNavigate", () => {
      pending?.abort();
      previous = pageHeading();
    });
    const unsubscribeRendered = router.subscribe(
      "onRendered",
      ({ fromLocation, pathChanged }) => {
        pending?.abort();
        if (!fromLocation || !pathChanged || focusPageHeading(previous)) return;

        // A lazy page leaves the old one or a fallback in place after this
        // event. Wait for its heading, unless the user acts first.
        const wait = new AbortController();
        pending = wait;
        const observer = new MutationObserver(() => {
          if (focusPageHeading(previous)) wait.abort();
        });
        observer.observe(document.body, { childList: true, subtree: true });
        const { signal } = wait;
        const cancel = () => wait.abort();
        signal.addEventListener("abort", () => observer.disconnect());
        document.addEventListener("keydown", cancel, { signal });
        document.addEventListener("pointerdown", cancel, { signal });
      },
    );
    return () => {
      unsubscribeNavigate();
      unsubscribeRendered();
      pending?.abort();
    };
  }, [router]);

  return null;
}
