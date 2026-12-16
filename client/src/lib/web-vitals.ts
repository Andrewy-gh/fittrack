import type { Metric } from "web-vitals";

export interface WebVitalSample {
  name: "LCP" | "INP" | "CLS" | "FCP" | "TTFB";
  value: number;
  rating: Metric["rating"];
  route: string;
  navigationType?: Metric["navigationType"];
}

type ReportedMetric = Pick<
  Metric,
  "id" | "name" | "value" | "rating" | "navigationType" | "navigationURL"
>;

const MAX_BATCH_SIZE = 5;
const TELEMETRY_PATH = "/telemetry/web-vitals";

function resolveTelemetryUrl(): string {
  const apiBase = import.meta.env.VITE_API_BASE_URL;
  if (apiBase && /^https?:\/\//.test(apiBase)) {
    try {
      return new URL(TELEMETRY_PATH, apiBase).toString();
    } catch {
      return TELEMETRY_PATH;
    }
  }
  return TELEMETRY_PATH;
}

function resolveMetricPathname(
  navigationURL: string | undefined,
  fallbackPathname: () => string,
): string {
  if (navigationURL) {
    try {
      return new URL(navigationURL).pathname;
    } catch {
      // Fall through to current pathname if navigationURL is malformed.
    }
  }
  return fallbackPathname();
}

/**
 * Maps concrete browser pathnames to bounded FitTrack route templates so
 * Prometheus labels never contain entity IDs or arbitrary user paths.
 * Keep in sync with allowedRoutes in server/internal/webvitals/handler.go.
 */
export function normalizeWebVitalsRoute(pathname: string): string {
  const clean =
    pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname || "/";

  switch (clean) {
    case "/":
    case "/privacy":
    case "/workouts":
    case "/workouts/new":
    case "/exercises":
    case "/analytics":
    case "/chat":
    case "/settings":
    case "/settings/assistants":
    case "/settings/training-profile":
      return clean;
    default:
      break;
  }

  if (/^\/workouts\/[^/]+\/edit$/.test(clean)) {
    return "/workouts/$workoutId/edit";
  }
  if (/^\/workouts\/[^/]+$/.test(clean)) {
    return "/workouts/$workoutId";
  }
  if (/^\/exercises\/[^/]+$/.test(clean)) {
    return "/exercises/$exerciseId";
  }
  if (clean === "/handler" || clean.startsWith("/handler/")) {
    return "/handler/$";
  }

  return "/other";
}

export function createWebVitalsReporter(options: {
  endpoint: string;
  getPathname: () => string;
  send?: (url: string, body: string) => void;
}) {
  const queue: WebVitalSample[] = [];
  const seenIds = new Set<string>();
  const send =
    options.send ??
    ((url: string, body: string) => {
      if (typeof navigator !== "undefined" && "sendBeacon" in navigator) {
        try {
          const blob = new Blob([body], { type: "application/json" });
          if (navigator.sendBeacon(url, blob)) {
            return;
          }
        } catch {
          // Cross-origin Blob sendBeacon can throw synchronously; fall back to fetch.
        }
      }
      if (typeof fetch !== "undefined") {
        void fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
          keepalive: true,
        }).catch(() => {
          // Telemetry delivery is best-effort and must never surface errors.
        });
      }
    });

  const flush = () => {
    if (queue.length === 0) return;
    const batch = queue.splice(0, queue.length);
    send(options.endpoint, JSON.stringify({ metrics: batch }));
  };

  const record = (metric: ReportedMetric) => {
    if (
      metric.name !== "LCP" &&
      metric.name !== "INP" &&
      metric.name !== "CLS" &&
      metric.name !== "FCP" &&
      metric.name !== "TTFB"
    ) {
      return;
    }

    // Deduplicate by metric.id so repeated visibilitychange callbacks for the
    // same page-lifetime CLS/INP instance do not double-count histogram samples.
    if (metric.id) {
      if (seenIds.has(metric.id)) {
        return;
      }
      seenIds.add(metric.id);
    }

    const pathname = resolveMetricPathname(
      metric.navigationURL,
      options.getPathname,
    );

    queue.push({
      name: metric.name,
      value: metric.value,
      rating: metric.rating,
      route: normalizeWebVitalsRoute(pathname),
      navigationType: metric.navigationType,
    });

    if (queue.length >= MAX_BATCH_SIZE) {
      flush();
    }
  };

  return { record, flush };
}

let started = false;

export function startWebVitalsReporting(): void {
  if (
    started ||
    typeof window === "undefined" ||
    import.meta.env.MODE === "test"
  ) {
    return;
  }
  started = true;

  const reporter = createWebVitalsReporter({
    endpoint: resolveTelemetryUrl(),
    getPathname: () => window.location.pathname,
  });

  const flushOnHide = () => {
    if (document.visibilityState === "hidden") {
      reporter.flush();
    }
  };

  document.addEventListener("visibilitychange", flushOnHide);
  window.addEventListener("pagehide", reporter.flush);

  void import("web-vitals")
    .then(({ onCLS, onFCP, onINP, onLCP, onTTFB }) => {
      onLCP(reporter.record);
      onINP(reporter.record);
      onCLS(reporter.record);
      onFCP(reporter.record);
      onTTFB(reporter.record);
    })
    .catch(() => {
      // Ignore dynamic import failures in offline/restricted environments.
    });
}
