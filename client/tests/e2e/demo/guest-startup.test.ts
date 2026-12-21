import { expect, test } from "@playwright/test";

test.skip(
  !process.env.VITE_PROJECT_ID ||
    !process.env.VITE_PUBLISHABLE_CLIENT_KEY ||
    (process.env.E2E_FRONTEND_MODE ??
      (process.env.CI ? "preview" : "development")) !== "preview",
  "Requires the production worker and a configured Stack build",
);

test.use({ viewport: { width: 390, height: 844 } });

test("a cached workout list opens offline even with a stale session hint and no auth chunk", async ({
  context,
  page,
}) => {
  const authRequests: string[] = [];
  context.on("request", (request) => {
    if (
      /stack-runtime|rrweb|stripe|stack-auth|stackframe/i.test(request.url())
    ) {
      authRequests.push(new URL(request.url()).pathname);
    }
  });
  await page.goto("/workouts");
  const workout = page.getByRole("link", { name: /lower body/i }).first();
  await expect(workout).toBeVisible();
  const menu = page.getByRole("button", { name: "Open navigation menu" });
  await expect(menu).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(
    false,
  );
  expect(authRequests).toEqual([]);

  // Another tab left a hint after this shell was installed. No account data
  // should be inferred from it, nor should the guest need the network.
  await context.setOffline(true);
  await context.addCookies([
    { name: "stack-access", value: "stale", url: page.url() },
  ]);
  // Restore the prior install's preferences before the new page starts,
  // not while the previous, already signed-out tab is still reconciling.
  await page.addInitScript(() => {
    localStorage.setItem("fittrack.timer.subscriber", "existing-account");
    localStorage.setItem("fittrack.timer.existing-account", "background");
  });
  await page.reload();
  await expect(page.getByText(/offline\. showing demo data/i)).toBeVisible();
  await expect(workout).toBeVisible();
  await workout.click();
  await expect(
    page.getByTestId("workout-detail-exercise-card").first(),
  ).toBeVisible();
  expect(
    await page.evaluate(() =>
      localStorage.getItem("fittrack.timer.existing-account"),
    ),
  ).toBe("background");
  await menu.click();
  await page
    .getByRole("link", { name: "Exercises", exact: true })
    .or(page.getByRole("menuitem", { name: "Exercises", exact: true }))
    .click();
  await page.getByText("Deadlift", { exact: true }).first().click();
  await expect(
    page.getByRole("heading", { name: "Deadlift", exact: true }),
  ).toBeVisible();
});

test("an offline exercise detail keeps its progress usable when the chart first scrolls into view", async ({
  context,
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/exercises/3");
  const strength = page.getByRole("heading", {
    name: "Best Strength Estimate",
  });
  await expect(strength).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await context.setOffline(true);
  await page.reload();
  await strength.scrollIntoViewIfNeeded();
  const progress = page.getByRole("table", { name: "Best Strength Estimate" });
  await expect(
    progress.getByRole("cell", { name: /[1-9].* lb$/ }).first(),
  ).toBeVisible();
  await page.getByRole("button", { name: "Next graph" }).click();
  await expect(
    page.getByRole("heading", { name: "Average Strength Estimate" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Deadlift", exact: true }),
  ).toBeVisible();
});

test("an open mobile menu stays usable when the drawer finishes loading", async ({
  page,
}) => {
  const drawer = /\/nav-side-drawer-[^/]+\.js$/;
  const download = Promise.withResolvers<void>();
  await page.route(drawer, async (route) => {
    await download.promise;
    await route.continue();
  });
  await page.goto("/workouts");
  const trigger = page.getByRole("button", { name: "Open navigation menu" });
  await trigger.press("Enter");
  const exercises = page.getByRole("menuitem", {
    name: "Exercises",
    exact: true,
  });
  await exercises.focus();
  const response = page.waitForResponse(drawer);
  download.resolve();
  await (await response).finished();
  await expect(exercises).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
});

test("after first use under worker control the full chart and drawer reopen offline", async ({
  context,
  page,
}) => {
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await page.goto("/exercises/3");
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller))
    .toBe(true);

  for (const offline of [false, true]) {
    if (offline) {
      await context.setOffline(true);
      await page.reload();
    }
    const trigger = page.getByRole("button", { name: "Open navigation menu" });
    await expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
    await trigger.click();
    await page.getByRole("button", { name: "Close navigation menu" }).click();
    await page
      .getByRole("heading", { name: "Best Strength Estimate" })
      .scrollIntoViewIfNeeded();
    await page.getByRole("button", { name: "Scroll left" }).click();
    await expect(
      page.getByRole("button", { name: "Scroll right" }),
    ).toBeVisible();
  }
});

test("late cookie discovery without Cookie Store leaves an open guest menu intact", async ({
  context,
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(window, "cookieStore", { value: undefined }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Guest user menu" }).click();
  const signIn = page.getByRole("menuitem", { name: "Sign in" });
  await expect(signIn).toBeEnabled();
  await signIn.focus();
  const loaded = page.waitForResponse(/\/assets\/stack-runtime-.*\.js$/);
  await context.addCookies([
    { name: "stack-access", value: "stale", url: page.url() },
  ]);
  // Without a callback signal, a guest checks for cookies when focus returns.
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const response = await loaded;
  expect(response.ok()).toBe(true);
  await response.finished();
  await expect(signIn).toBeFocused();
  // The original menu must still work, without having to reopen it.
  await page.route("**/handler/sign-in**", (route) =>
    route.fulfill({ body: "Sign in" }),
  );
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/handler\/sign-in\?/);
});

test.describe("Stack callback", () => {
  test.use({ serviceWorkers: "block" });

  test("consumes the code once and reaches the requested page, not the sign-in default", async ({
    page,
    context,
    baseURL,
  }) => {
    const origin = new URL(baseURL ?? "").origin;
    const destination = origin + "/?from=provider#return";
    const user = "22222222-2222-4222-8222-222222222222";
    const verifier = "a".repeat(44);
    await context.addCookies([
      { name: "stack-oauth-outer-test", value: verifier, url: origin },
    ]);
    let exchanges = 0;
    // Exercise the installed SDK, but never exchange a real code or contact a provider.
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin === origin) return route.continue();
      if (url.pathname.endsWith("/auth/oauth/token")) {
        const params = new URLSearchParams(route.request().postData() ?? "");
        if (params.get("grant_type") === "refresh_token") {
          expect(params.get("refresh_token")).toBe("fixture");
        } else {
          expect(params.get("code")).toBe("test-code");
          expect(params.get("code_verifier")).toBe(verifier);
          exchanges++;
        }
        const payload = Buffer.from(
          JSON.stringify({
            sub: user,
            exp: Math.floor(Date.now() / 1000) + 3600,
            iat: Math.floor(Date.now() / 1000),
            project_id: process.env.VITE_PROJECT_ID,
            iss: "https://fixture.invalid",
            aud: "test",
            branch_id: "main",
            refresh_token_id: "fixture",
            role: "authenticated",
            name: "Test account",
            email: "test@example.test",
            email_verified: true,
            selected_team_id: null,
            is_anonymous: false,
            is_restricted: false,
            restricted_reason: null,
            requires_totp_mfa: false,
          }),
        ).toString("base64url");
        return route.fulfill({
          json: {
            token_type: "Bearer",
            access_token: "e30." + payload + ".fixture",
            refresh_token: "fixture",
            expires_in: 3600,
            after_callback_redirect_url: destination,
            is_new_user: false,
          },
        });
      }
      if (url.pathname.endsWith("/users/me")) {
        return route.fulfill({
          json: {
            id: user,
            display_name: "Test account",
            primary_email: "test@example.test",
            primary_email_verified: true,
            profile_image_url: null,
            auth_with_email: true,
            has_password: true,
            selected_team_id: null,
            selected_team: null,
            client_metadata: null,
            client_read_only_metadata: null,
            oauth_providers: [],
            is_anonymous: false,
            is_restricted: false,
            signed_up_at_millis: Date.now(),
          },
        });
      }
      return route.abort();
    });
    // A connection drop on the provider return must not lose the one-time code.
    await page.route("**/assets/stack-runtime-*.js", (route) => route.abort(), {
      times: 1,
    });
    await page.goto("/handler/oauth-callback?state=test&code=test-code");
    await page.getByRole("button", { name: "Refresh App" }).click();
    await expect(page).toHaveURL(destination);
    await expect(
      page.getByRole("button", { name: "Open account menu" }),
    ).toBeVisible();
    expect(exchanges).toBe(1);
  });
});
