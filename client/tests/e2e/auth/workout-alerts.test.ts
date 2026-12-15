import { test, expect } from "@playwright/test";
import { authStatePath, hasAuthState } from "../helpers/local-e2e-auth";

test.use({
  storageState: authStatePath,
  viewport: { width: 390, height: 844 },
  hasTouch: true,
});

test.beforeEach(() => {
  test.skip(
    !hasAuthState(),
    "Requires the local authenticated workout fixture",
  );
});

test("workout alerts request permission only on opt-in and replace pending reminders", async ({
  page,
}) => {
  // Never subscribe a real device or contact a push service during browser tests.
  await page.addInitScript(() => {
    let attempts = 0;
    Object.defineProperty(Notification, "permission", {
      get: () => (attempts === 1 ? "denied" : "granted"),
    });
    const subscription = {
      endpoint: "https://web.push.apple.com/browser-fixture",
      toJSON: () => ({ keys: { auth: "fixture", p256dh: "fixture" } }),
    };
    const registration = {
      active: {
        postMessage: (_message: string, ports: MessagePort[]) =>
          ports[0]?.postMessage("ready"),
      },
      pushManager: {
        subscribe: async () => {
          attempts++;
          if (attempts === 1) throw new Error("permission refused");
          return subscription;
        },
        getSubscription: async () => {
          sessionStorage.setItem("fixture-setup", String(attempts));
          return subscription;
        },
      },
    };
    Object.defineProperty(navigator.serviceWorker, "getRegistration", {
      value: async () => registration,
    });
  });
  const sent: Array<{
    action: string;
    revision: number;
    dueAt?: number;
    kind?: string;
  }> = [];
  await page.route("**/api/workout-timer", async (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({ json: { publicKey: "fixture" } });
    sent.push(route.request().postDataJSON());
    await route.fulfill({ status: 204 });
  });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await page.addLocatorHandler(button("Not now"), async (prompt) =>
    prompt.click(),
  );
  await page.goto("/workouts/new");
  const alerts = page.getByRole("switch", { name: "Timer alerts" });
  // The bell stays usable for local audio before push setup finishes.
  // Wait for the fixture specifically so this test exercises permission.
  const waitForSetup = (attempts: number) =>
    page.waitForFunction(
      (n) => sessionStorage.getItem("fixture-setup") === String(n),
      attempts,
    );
  await waitForSetup(0);
  await expect(alerts).not.toBeChecked();
  await alerts.click();
  await expect(page.getByText(/In-app sound only/)).toBeVisible();
  await expect(alerts).toBeChecked();
  await alerts.click();
  await expect(alerts).not.toBeChecked();
  await waitForSetup(1);
  await alerts.click();
  await expect(alerts).toBeChecked();
  await expect(page.getByText(/In-app sound only/)).toHaveCount(0);
  expect(sent).toEqual([]);
  await page.getByRole("link", { name: "Add Exercise" }).click();
  await page.getByLabel("Search exercises").fill("Fixture loaded carry");
  await button("Add").click();
  await button("Start set").click();
  await page.getByLabel("Weight per hand (lb)").fill("10");
  await page.getByLabel("Carry target (seconds, optional)").fill("60");
  await button("Start timer").click();
  await expect.poll(() => sent.at(-1)?.kind).toBe("carry");
  const bell = button("Timer alerts");
  await expect(bell).toHaveAttribute("aria-pressed", "true");
  await bell.click();
  await expect.poll(() => sent.at(-1)?.action).toBe("cancel");
  await bell.click();
  await expect.poll(() => sent.at(-1)?.kind).toBe("carry");
  await button("Pause workout").click();
  await expect.poll(() => sent.at(-1)?.action).toBe("cancel");
  await button("Resume workout").click();
  await expect.poll(() => sent.at(-1)?.action).toBe("schedule");
  await button("Finish set").click({ timeout: 15000 });
  await expect.poll(() => sent.at(-1)?.kind).toBe("rest");
  const before = sent.at(-1)?.dueAt;
  await button("+15s").click();
  await expect.poll(() => sent.at(-1)?.dueAt).toBe(Number(before) + 15000);
  await button("−15s").click();
  await expect.poll(() => sent.at(-1)?.dueAt).toBe(before);
  await button("Start set").click();
  await expect.poll(() => sent.at(-1)?.action).toBe("cancel");
  expect(
    sent.every((c, i) => i === 0 || c.revision > Number(sent[i - 1]?.revision)),
  ).toBe(true);
});
