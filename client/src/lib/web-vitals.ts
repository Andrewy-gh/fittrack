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
  let hidden =
    typeof document !== "undefined" && document.visibilityState === "hidden";
  const pending = new Map<string, WebVitalSample>();
  const sentIds = new Set<string>();
  const send =
    options.send ??
    ((url: string, body: string) => {
      // sendBeacon always includes credentials. Keep page URLs and cookies
      // out of the request as well as out of the normalized payload.
      if (typeof fetch === "undefined") return;
      void fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        credentials: "omit",
        referrerPolicy: "no-referrer",
        keepalive: true,
      }).catch(() => {
        // Best-effort telemetry must not interfere with navigation.
      });
    });

  const flush = () => {
    if (pending.size === 0) return;
    const metrics = Array.from(pending.values());
    for (const id of pending.keys()) sentIds.add(id);
    pending.clear();
    send(options.endpoint, JSON.stringify({ metrics }));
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

    // The server validates batches atomically. Drop isolated outliers here
    // rather than losing other metrics from the same navigation.
    const maxValue = metric.name === "CLS" ? 100 : 300_000;
    if (
      !Number.isFinite(metric.value) ||
      metric.value < 0 ||
      metric.value > maxValue ||
      sentIds.has(metric.id)
    ) {
      return;
    }

    const pathname = resolveMetricPathname(
      metric.navigationURL,
      options.getPathname,
    );

    pending.set(metric.id, {
      name: metric.name,
      value: metric.value,
      rating: metric.rating,
      route: normalizeWebVitalsRoute(pathname),
      navigationType: metric.navigationType,
    });

    if (pending.size >= MAX_BATCH_SIZE) {
      flush();
    } else if (hidden) {
      // Coalesce late callbacks from the same turn without waiting for another
      // lifecycle event or a timer that the browser may suspend.
      queueMicrotask(flush);
    }
  };

  const onVisibilityChange = () => {
    // web-vitals finalizes several metrics in window capture listeners.
    // Wait for them all before entering late-delivery mode: browsers may
    // drain microtasks between listeners on the same visibility event.
    hidden = document.visibilityState === "hidden";
    if (hidden) flush();
  };

  return { record, flush, onVisibilityChange };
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

  document.addEventListener("visibilitychange", reporter.onVisibilityChange);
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
