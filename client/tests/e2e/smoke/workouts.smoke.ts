import { expect, test, type Locator, type Page } from "@playwright/test";

// Locator.press focuses even controls removed from the tab order. Traverse
// instead, bounding the search without fixing the exact number of tab stops.
async function activateByKeyboard(target: Locator) {
  await expect(target).toBeVisible();
  const keyboard = target.page().keyboard;
  for (let step = 0; step < 30; step++) {
    if (await target.evaluate((element) => element === document.activeElement))
      break;
    await keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
  await keyboard.press("Enter");
}

test("workout landmarks lead to a keyboard-editable Notes dialog with accessible error recovery", async ({
  page,
  browserName,
}) => {
  await page.goto("/workouts");
  await expect(page.getByRole("main")).toMatchAriaSnapshot(`
    - main:
      - heading "Workouts" [level=1]
      - link "New Workout"
      - region "Recent Workouts":
        - heading "Recent Workouts" [level=2]
        - combobox "Focus Area"
  `);

  const create = page.getByRole("link", { name: "New Workout" });
  // Windows WebKit skips native links even on a bare page. Check that the
  // app hasn't excluded this link, then start keyboard navigation from it.
  if (browserName === "webkit" && process.platform === "win32") {
    await expect(create).toHaveJSProperty("tabIndex", 0);
    await create.focus();
  }
  await activateByKeyboard(create);
  const trigger = page.getByRole("button", { name: /^Notes(?: |$)/ });
  await activateByKeyboard(trigger);
  const dialog = page.getByRole("dialog", { name: "Notes" });
  await expect(dialog).toMatchAriaSnapshot(`
    - dialog "Notes":
      - heading "Notes"
      - textbox "Notes"
      - button "Close"
  `);
  const notes = dialog.getByRole("textbox", { name: "Notes" });
  await expect(notes).toBeFocused();
  await notes.fill("x".repeat(257));
  const error = "Notes must be 256 characters or less.";
  await expect(dialog.getByRole("alert")).toHaveText(error);
  await expect(notes).toHaveAccessibleDescription(error);
  await expect(notes).toHaveAttribute("aria-invalid", "true");

  const longNote = "🏋".repeat(256);
  await notes.fill(longNote);
  await page.keyboard.press("Escape");
  await expect(trigger).toHaveAccessibleName(`Notes ${"🏋".repeat(64)}…`);
  await page.keyboard.press("Enter");
  await expect(notes).toHaveValue(longNote);

  await notes.fill("Easy day");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(notes).toHaveAccessibleDescription("8/256 characters");
  await expect(notes).not.toHaveAttribute("aria-invalid", "true");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAccessibleName("Notes Easy day");
});

async function expectReadableRow(row: Locator, labels: string[]) {
  await expect(row).toBeVisible();
  const chevron = await row.locator("svg").boundingBox();
  if (!chevron) throw new Error("Missing workout row chevron");

  const rendered = await Promise.all(
    labels.map(async (label) => {
      const bounds = await row
        .getByText(label, { exact: true })
        .evaluate((element) => {
          const range = document.createRange();
          range.selectNodeContents(element);
          const { left, right } = element.getBoundingClientRect();
          return {
            left,
            right,
            lines: Array.from(
              range.getClientRects(),
              ({ left, right, top, bottom }) => ({
                left,
                right,
                top,
                bottom,
              }),
            ),
          };
        });
      const preview = label.slice(0, 20);
      expect(bounds.lines.length, `${preview} renders text`).toBeGreaterThan(0);
      expect
        .soft(
          bounds.lines.every(
            ({ left, right }) =>
              left >= bounds.left - 1 &&
              right <= Math.min(bounds.right + 1, chevron.x),
          ),
          `${preview} fits before the chevron`,
        )
        .toBe(true);
      return bounds.lines;
    }),
  );

  for (const [index, lines] of rendered.entries()) {
    for (const other of rendered.slice(index + 1)) {
      expect
        .soft(
          lines.some((a) =>
            other.some(
              (b) =>
                a.left < b.right &&
                b.left < a.right &&
                a.top < b.bottom &&
                b.top < a.bottom,
            ),
          ),
          `${labels[index]?.slice(0, 20)} does not overlap other row text`,
        )
        .toBe(false);
    }
  }
}

async function expectNoPageOverflow(page: Page) {
  expect
    .soft(
      await page.evaluate(() => document.documentElement.scrollWidth),
      "page fits the viewport",
    )
    .toBe(320);
}

test.describe("workout history reflow", () => {
  test.use({ viewport: { width: 320, height: 800 }, timezoneId: "UTC" });

  for (const rootSize of [16, 32]) {
    for (const theme of ["light", "dark"]) {
      test(`keeps workout history readable and openable at ${rootSize}px in ${theme} mode`, async ({
        page,
      }) => {
        const maxFocus = "m".repeat(256);
        // Guest fixtures from the workout history audit, with both date intents.
        await page.addInitScript(
          ({ maxFocus, rootSize, theme }) => {
            const workouts = Array.from({ length: 11 }, (_, i) => {
              const day = `2026-09-${30 - i}`;
              const time = `${day}T23:59:00Z`;
              const hasTime = i !== 9;
              return {
                id: 9001 + i,
                date: hasTime ? time : day,
                dateIntent: hasTime
                  ? { kind: "instant" }
                  : { kind: "calendar", date: day },
                user_id: "demo-user",
                notes: `History audit workout ${9001 + i}`,
                created_at: time,
                updated_at: time,
                workout_focus:
                  i === 10
                    ? undefined
                    : i === 9
                      ? maxFocus
                      : `Session ${i + 1}`,
              };
            });
            localStorage.setItem(
              "fittrack-demo-workouts",
              JSON.stringify(workouts),
            );
            localStorage.setItem("fittrack-demo-sets", "[]");
            localStorage.setItem("vite-ui-theme", theme);
            document.addEventListener(
              "DOMContentLoaded",
              () => {
                document.documentElement.style.fontSize = `${rootSize}px`;
              },
              { once: true },
            );
          },
          { maxFocus, rootSize, theme },
        );
        await page.goto("/workouts?page=1");
        await expect(page.locator("html")).toHaveClass(
          new RegExp(`\\b${theme}\\b`),
        );
        await expect(page.locator("html")).toHaveCSS(
          "font-size",
          `${rootSize}px`,
        );
        await page.evaluate(() => document.fonts.ready.then(() => undefined));

        const heading = page.getByRole("heading", {
          name: "Workouts",
          exact: true,
        });
        const create = page.getByRole("link", { name: "New Workout" });
        const title = await heading.boundingBox();
        const button = await create.boundingBox();
        if (!title || !button) throw new Error("Missing workout header");
        expect.soft(title.x + title.width).toBeLessThanOrEqual(320);
        expect.soft(button.x + button.width).toBeLessThanOrEqual(320);
        expect
          .soft(
            button.y >= title.y + title.height ||
              button.x >= title.x + title.width,
          )
          .toBe(true);

        const region = page.getByRole("region", { name: "Recent Workouts" });
        const rowFor = (date: string) =>
          region.getByTestId("workout-card").filter({ hasText: date });
        const lastOnFirstPage = rowFor("Mon 09/21/2026");
        await expectReadableRow(rowFor("Tue 09/22/2026"), [
          "SESSION 9",
          "Tue 09/22/2026",
          "11:59 PM",
        ]);
        await expectReadableRow(lastOnFirstPage, [
          maxFocus.toUpperCase(),
          "Mon 09/21/2026",
        ]);
        await expect(lastOnFirstPage.getByText("11:59 PM")).toHaveCount(0);
        await expectNoPageOverflow(page);

        await region.getByRole("link", { name: "Go to next page" }).click();
        const firstOnSecondPage = rowFor("Sun 09/20/2026");
        await expectReadableRow(firstOnSecondPage, [
          "Sun 09/20/2026",
          "11:59 PM",
        ]);
        await expectNoPageOverflow(page);
        await firstOnSecondPage.click();
        await expect(page).toHaveURL(/\/workouts\/9011$/);
        await expect(
          page.getByText("History audit workout 9011"),
        ).toBeVisible();

        await page.goBack();
        await region.getByRole("link", { name: "Go to previous page" }).click();
        await lastOnFirstPage.click();
        await expect(page).toHaveURL(/\/workouts\/9010$/);
        await expect(
          page.getByText("History audit workout 9010"),
        ).toBeVisible();

        if (rootSize === 32) {
          await page.goto(`/workouts?exactFocus=${maxFocus}`);
          const filter = page.getByRole("combobox", { name: "Focus Area" });
          const label = filter.getByText(maxFocus, { exact: true });
          await expect(label).toBeVisible();
          const controlBox = await filter.boundingBox();
          const labelBox = await label.boundingBox();
          if (!controlBox || !labelBox) throw new Error("Missing focus filter");
          expect.soft(labelBox.y).toBeGreaterThanOrEqual(controlBox.y);
          expect
            .soft(labelBox.y + labelBox.height)
            .toBeLessThanOrEqual(controlBox.y + controlBox.height);
          await expectNoPageOverflow(page);
        }

        await page.evaluate(() => {
          localStorage.setItem(
            "workout-entry-form-data",
            JSON.stringify({
              date: "2026-09-30",
              exercises: [],
            }),
          );
        });
        await page.goto("/workouts");
        await expect(
          page.getByRole("link", { name: "Resume manual workout" }),
        ).toBeVisible();
        await expect(create).toHaveCount(0);
        await expect(heading).toBeVisible();
        await expect(page.locator("html")).toHaveCSS(
          "font-size",
          `${rootSize}px`,
        );
        const draftTitle = await heading.boundingBox();
        if (!draftTitle) throw new Error("Missing workout title with a draft");
        expect.soft(draftTitle.x + draftTitle.width).toBeLessThanOrEqual(320);
        await expectNoPageOverflow(page);
      });
    }
  }
});
