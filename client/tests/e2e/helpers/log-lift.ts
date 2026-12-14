import type { Page } from "@playwright/test";

export async function logLift(page: Page, reps: string, weight?: string) {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Edit current set").click();
  const dialog = page.getByRole("dialog", { name: "Next set" });
  if (weight !== undefined) await dialog.getByLabel("Weight (lb)").fill(weight);
  await dialog.getByLabel("Reps", { exact: true }).fill(reps);
  await button("Update set").click();
  await button("Start set").click();
  await button("Finish set").click();
}
