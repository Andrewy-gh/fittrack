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

/** Names each page and recovers focus when navigation removes the focused element. */
export function RouteAnnouncer() {
  const router = useRouter();
  const title = useMatches({
    select: (matches) => {
      const titles = matches.flatMap((match) => match.staticData.title ?? []);
      return titles[titles.length - 1];
    },
  });

  useEffect(() => {
    document.title = title ? `${title} | FitTrack` : DEFAULT_TITLE;
  }, [title]);

  useEffect(() => {
    let previousHeading: HTMLElement | null = null;
    let lost: Element | null = null;

    const observer = new MutationObserver(recover);

    function stop() {
      observer.disconnect();
      document.removeEventListener("keydown", stop);
      document.removeEventListener("pointerdown", stop);
    }

    function recover() {
      if (!lost || lost.isConnected) return;
      // The page chose its own target.
      if (document.activeElement && document.activeElement !== document.body) {
        stop();
        return;
      }
      const heading = pageHeading();
      if (!heading || heading === previousHeading) return;
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
      // A loading heading can be replaced too, so follow this one.
      lost = heading;
    }

    const unsubscribeNavigate = router.subscribe("onBeforeNavigate", () => {
      stop();
      const active = document.activeElement;
      previousHeading = pageHeading();
      lost = active === document.body ? null : active;
    });
    const unsubscribeRendered = router.subscribe(
      "onRendered",
      ({ pathChanged }) => {
        stop();
        if (!pathChanged || !lost) return;
        // A lazy page can leave the old one or a fallback in place after this
        // event. Keep watching until the user acts.
        observer.observe(document.body, { childList: true, subtree: true });
        document.addEventListener("keydown", stop);
        document.addEventListener("pointerdown", stop);
        recover();
      },
    );
    return () => {
      unsubscribeNavigate();
      unsubscribeRendered();
      stop();
    };
  }, [router]);

  return null;
}
