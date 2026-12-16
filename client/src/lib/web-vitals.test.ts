import { describe, expect, it, vi } from "vitest";
import { createWebVitalsReporter, normalizeWebVitalsRoute } from "./web-vitals";

describe("normalizeWebVitalsRoute", () => {
  it("preserves static FitTrack routes and trims trailing slashes", () => {
    expect(normalizeWebVitalsRoute("/")).toBe("/");
    expect(normalizeWebVitalsRoute("/workouts/")).toBe("/workouts");
    expect(normalizeWebVitalsRoute("/workouts/new")).toBe("/workouts/new");
    expect(normalizeWebVitalsRoute("/analytics")).toBe("/analytics");
    expect(normalizeWebVitalsRoute("/chat")).toBe("/chat");
    expect(normalizeWebVitalsRoute("/settings/training-profile")).toBe(
      "/settings/training-profile",
    );
  });

  it("scrubs dynamic IDs and unknown paths into bounded route templates", () => {
    expect(normalizeWebVitalsRoute("/workouts/12345")).toBe(
      "/workouts/$workoutId",
    );
    expect(normalizeWebVitalsRoute("/workouts/12345/edit")).toBe(
      "/workouts/$workoutId/edit",
    );
    expect(normalizeWebVitalsRoute("/exercises/987")).toBe(
      "/exercises/$exerciseId",
    );
    expect(normalizeWebVitalsRoute("/handler/sign-in")).toBe("/handler/$");
    expect(normalizeWebVitalsRoute("/unknown/private-token")).toBe("/other");
  });
});

describe("createWebVitalsReporter", () => {
  it("batches metrics with normalized routes and flushes on demand or batch limit", () => {
    const sent: Array<{ url: string; body: string }> = [];
    const send = vi.fn((url: string, body: string) => {
      sent.push({ url, body });
    });

    const reporter = createWebVitalsReporter({
      endpoint: "/telemetry/web-vitals",
      getPathname: () => "/workouts/42/edit",
      send,
    });

    reporter.record({
      id: "v6-lcp-1",
      name: "LCP",
      value: 1950,
      rating: "good",
      navigationType: "navigate",
    });
    reporter.record({
      id: "v6-cls-1",
      name: "CLS",
      value: 0.02,
      rating: "good",
      navigationType: "navigate",
    });

    expect(send).not.toHaveBeenCalled();

    reporter.flush();
    expect(send).toHaveBeenCalledTimes(1);
    expect(sent[0]?.url).toBe("/telemetry/web-vitals");
    expect(JSON.parse(sent[0]?.body ?? "{}")).toEqual({
      metrics: [
        {
          name: "LCP",
          value: 1950,
          rating: "good",
          route: "/workouts/$workoutId/edit",
          navigationType: "navigate",
        },
        {
          name: "CLS",
          value: 0.02,
          rating: "good",
          route: "/workouts/$workoutId/edit",
          navigationType: "navigate",
        },
      ],
    });

    // Empty flush is a no-op
    reporter.flush();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("attributes late metrics to metric.navigationURL even after SPA navigation changes pathname", () => {
    const sent: Array<{ url: string; body: string }> = [];
    let currentPath = "/workouts";
    const reporter = createWebVitalsReporter({
      endpoint: "/telemetry/web-vitals",
      getPathname: () => currentPath,
      send: (url, body) => {
        sent.push({ url, body });
      },
    });

    // User navigates away before LCP/CLS fire on visibilitychange.
    currentPath = "/workouts/999";
    reporter.record({
      id: "v6-lcp-landing",
      name: "LCP",
      value: 2300,
      rating: "good",
      navigationType: "navigate",
      navigationURL: "https://fittrack.fly.dev/workouts",
    });
    reporter.flush();

    expect(JSON.parse(sent[0]?.body ?? "{}")).toEqual({
      metrics: [
        {
          name: "LCP",
          value: 2300,
          rating: "good",
          route: "/workouts",
          navigationType: "navigate",
        },
      ],
    });
  });

  it("keeps the latest pending value and never counts an already sent metric twice", () => {
    const sent: Array<{ url: string; body: string }> = [];
    const reporter = createWebVitalsReporter({
      endpoint: "/telemetry/web-vitals",
      getPathname: () => "/analytics",
      send: (url, body) => {
        sent.push({ url, body });
      },
    });

    reporter.record({
      id: "v6-cls-same",
      name: "CLS",
      value: 0.03,
      rating: "good",
      navigationType: "navigate",
      navigationURL: "https://fittrack.fly.dev/analytics",
    });
    reporter.record({
      id: "v6-cls-same",
      name: "CLS",
      value: 0.05,
      rating: "good",
      navigationType: "navigate",
      navigationURL: "https://fittrack.fly.dev/analytics",
    });
    reporter.flush();
    reporter.record({
      id: "v6-cls-same",
      name: "CLS",
      value: 0.07,
      rating: "good",
      navigationType: "navigate",
    });
    reporter.flush();

    expect(sent).toHaveLength(1);
    expect(JSON.parse(sent[0]?.body ?? "{}")).toEqual({
      metrics: [
        {
          name: "CLS",
          value: 0.05,
          rating: "good",
          route: "/analytics",
          navigationType: "navigate",
        },
      ],
    });
  });

  it("keeps invalid observations from rejecting the remaining batch", () => {
    const send = vi.fn();
    const reporter = createWebVitalsReporter({
      endpoint: "/telemetry/web-vitals",
      getPathname: () => "/",
      send,
    });
    for (const value of [-1, NaN, Infinity, 300001]) {
      reporter.record({
        id: String(value),
        name: "TTFB",
        value,
        rating: "poor",
        navigationType: "navigate",
      });
    }
    reporter.record({
      id: "shift",
      name: "CLS",
      value: 101,
      rating: "poor",
      navigationType: "navigate",
    });
    reporter.record({
      id: "paint",
      name: "LCP",
      value: 1900,
      rating: "good",
      navigationType: "navigate",
    });
    reporter.flush();

    expect(send).toHaveBeenCalledTimes(1);
    expect(JSON.parse(send.mock.calls[0]?.[1])).toEqual({
      metrics: [
        {
          name: "LCP",
          value: 1900,
          rating: "good",
          route: "/",
          navigationType: "navigate",
        },
      ],
    });
  });

  it("batches late samples while hidden without credentials or a referrer", async () => {
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden");
    const fetch = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetch);
    try {
      const reporter = createWebVitalsReporter({
        endpoint: "/telemetry/web-vitals",
        getPathname: () => "/",
      });
      const ttfb = {
        name: "TTFB",
        value: 310,
        rating: "good",
        navigationType: "navigate",
      } as const;
      const lcp = {
        name: "LCP",
        value: 1800,
        rating: "good",
        navigationType: "navigate",
      } as const;
      reporter.record({ id: "late", ...ttfb });
      reporter.record({ id: "also-late", ...lcp });
      await Promise.resolve();
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(fetch).toHaveBeenCalledWith(
        "/telemetry/web-vitals",
        expect.objectContaining({
          credentials: "omit",
          referrerPolicy: "no-referrer",
          keepalive: true,
        }),
      );
      expect(JSON.parse(fetch.mock.calls[0]?.[1].body)).toEqual({
        metrics: [
          { ...ttfb, route: "/" },
          { ...lcp, route: "/" },
        ],
      });
      reporter.record({
        id: "last",
        name: "CLS",
        value: 0,
        rating: "good",
        navigationType: "navigate",
      });
      await Promise.resolve();
      expect(fetch).toHaveBeenCalledTimes(2);
    } finally {
      visibility.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("auto-flushes when queue reaches five metrics", () => {
    const send = vi.fn();
    const reporter = createWebVitalsReporter({
      endpoint: "/telemetry/web-vitals",
      getPathname: () => "/",
      send,
    });

    for (const [idx, name] of (
      ["TTFB", "FCP", "LCP", "CLS", "INP"] as const
    ).entries()) {
      reporter.record({
        id: `v6-auto-${idx}`,
        name,
        value: 10,
        rating: "good",
        navigationType: "navigate",
      });
    }

    expect(send).toHaveBeenCalledTimes(1);
  });
});
