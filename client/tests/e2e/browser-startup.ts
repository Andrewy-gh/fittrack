import type { Page, Request, Response } from "@playwright/test";

/** Sanitized startup evidence, safe to retain before authentication begins. */
export type BrowserStartupResult = {
  readonly elapsedMs: number;
  readonly deadlineMs: number;
} & (
  | { readonly kind: "ready" }
  | {
      readonly kind: "failed";
      readonly reason: "deadline" | "navigation" | "module" | "bootstrap";
    }
);

/**
 * Load the real landing route once and wait for React's visible navigation.
 * Owns a fresh page, one total deadline, and all listeners; never bootstraps auth
 * or retries navigation. HTTP readiness remains Playwright webServer's job.
 */
export async function browserStartupReadiness(
  openPage: () => Promise<Page>,
  deadlineMs: number,
): Promise<BrowserStartupResult> {
  const started = performance.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  type Outcome =
    | { kind: "ready" }
    | {
        kind: "failed";
        reason: "deadline" | "navigation" | "module" | "bootstrap";
      };
  let fail: (outcome: Outcome) => void = () => {};
  const failure = new Promise<Outcome>((resolve) => {
    fail = resolve;
  });
  const deadline = new Promise<Outcome>((resolve) => {
    timer = setTimeout(
      () => resolve({ kind: "failed", reason: "deadline" }),
      deadlineMs,
    );
  });
  const finish = (outcome: Outcome): BrowserStartupResult => ({
    ...outcome,
    elapsedMs: Math.round(performance.now() - started),
    deadlineMs,
  });
  let page: Page;
  try {
    const pending = openPage();
    const created = await Promise.race([pending, deadline.then(() => null)]);
    if (!created) {
      // A page created after the deadline must never navigate.
      void pending.then((late) => late.close()).catch(() => {});
      return finish({ kind: "failed", reason: "deadline" });
    }
    page = created;
  } catch {
    clearTimeout(timer);
    return finish({ kind: "failed", reason: "bootstrap" });
  }
  const onPageError = () => fail({ kind: "failed", reason: "bootstrap" });
  const onResponse = (response: Response) => {
    if (
      response.request().resourceType() === "script" &&
      response.status() >= 400
    ) {
      fail({ kind: "failed", reason: "module" });
    }
  };
  const onRequestFailed = (request: Request) => {
    if (request.resourceType() === "script") {
      fail({ kind: "failed", reason: "module" });
    }
  };
  page.on("pageerror", onPageError);
  page.on("crash", onPageError);
  page.on("response", onResponse);
  page.on("requestfailed", onRequestFailed);
  let outcome: Outcome;
  try {
    const load = async (): Promise<Outcome> => {
      try {
        // DOMContentLoaded itself may wait on the cold module graph. Commit only
        // establishes navigation; the visible React link below establishes mount.
        const response = await page.goto("/", {
          waitUntil: "commit",
          timeout: deadlineMs,
        });
        if (!response?.ok()) return { kind: "failed", reason: "navigation" };
        const remaining = Math.max(
          1,
          deadlineMs - (performance.now() - started),
        );
        return await Promise.race([
          page
            .getByRole("link", { name: /^browse exercise history$/i })
            .waitFor({ state: "visible", timeout: remaining })
            .then((): Outcome => ({ kind: "ready" })),
          page
            .locator("vite-error-overlay")
            .waitFor({ state: "attached", timeout: remaining })
            .then((): Outcome => ({ kind: "failed", reason: "module" })),
          page
            .getByRole("heading", { name: "Something went wrong", exact: true })
            .waitFor({ state: "visible", timeout: remaining })
            .then((): Outcome => ({ kind: "failed", reason: "bootstrap" })),
        ]);
      } catch (error) {
        return {
          kind: "failed",
          reason:
            error instanceof Error && error.name === "TimeoutError"
              ? "deadline"
              : "navigation",
        };
      }
    };
    outcome = await Promise.race([load(), failure, deadline]);
  } finally {
    page.off("pageerror", onPageError);
    page.off("crash", onPageError);
    page.off("response", onResponse);
    page.off("requestfailed", onRequestFailed);
  }
  try {
    // Cleanup shares the original deadline, even if Chromium has stopped responding.
    const closed = page.close().then(() => outcome);
    const result = await Promise.race([closed, deadline]);
    return finish(outcome.kind === "failed" ? outcome : result);
  } catch {
    return finish(
      outcome.kind === "failed"
        ? outcome
        : { kind: "failed", reason: "bootstrap" },
    );
  } finally {
    clearTimeout(timer);
  }
}
