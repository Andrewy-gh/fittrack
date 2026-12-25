import { act, render, screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, beforeEach, expect, it } from "vitest";
import { ThemeProvider, useTheme } from "@/components/theme-provider";
import { Toaster } from "./sonner";

function SwitchTheme() {
  const { setTheme } = useTheme();
  return <button onClick={() => setTheme("dark")}>Dark</button>;
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  act(() => void toast.dismiss());
  localStorage.clear();
});

it("follows the FitTrack theme, including after a switch", async () => {
  render(
    <ThemeProvider>
      <SwitchTheme />
      <Toaster />
    </ThemeProvider>,
  );
  act(() => void toast("Saved"));
  await screen.findByText("Saved");
  const toaster = () => document.querySelector("[data-sonner-toaster]");
  expect(toaster()).toHaveAttribute("data-sonner-theme", "light");

  act(() => screen.getByRole("button", { name: "Dark" }).click());
  await waitFor(() =>
    expect(toaster()).toHaveAttribute("data-sonner-theme", "dark"),
  );
});
