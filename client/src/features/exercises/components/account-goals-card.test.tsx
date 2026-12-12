import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import type { AssistantTarget } from "@/client/types.gen";
import {
  beginExerciseGoalEdit,
  saveExerciseGoalEdit,
} from "../utils/exercise-goals";
import { AccountGoalsCard } from "./exercise-goals-card";

const fetchTargets = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client-config", () => ({}));
vi.mock("@/client/sdk.gen", () => ({ getExerciseTargets: fetchTargets }));

afterEach(() => {
  cleanup();
  localStorage.clear();
  fetchTargets.mockReset();
});

it("checks the account again before offering an old device goal for editing", async () => {
  const scope = { kind: "account", id: "a" } as const;
  const lookup = { exerciseId: 1, exerciseName: "Bench" };
  const edit = beginExerciseGoalEdit(scope, lookup, "lb");
  if (!edit) throw new Error("Missing device goal editor");
  expect(
    saveExerciseGoalEdit(scope, lookup, edit, {
      weight: "85",
      reps: "",
      frequency: "",
    }),
  ).toBe("ok");
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: 300_000 } },
  });
  client.setQueryData(["exercise-targets", "a"], []);
  let finish!: (value: { data: AssistantTarget[] }) => void;
  fetchTargets.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  render(
    <QueryClientProvider client={client}>
      <AccountGoalsCard
        scope={scope}
        userId="a"
        {...lookup}
      />
    </QueryClientProvider>,
  );
  expect(screen.queryByText("85 lb")).toBeNull();
  expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  expect(fetchTargets).toHaveBeenCalledOnce();
  finish({ data: [{ exerciseId: 1, unit: "lb", weight: 105, version: 1 }] });
  expect(await screen.findByText("105 lb")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  expect(screen.getByLabelText("Target Weight (lb)")).toHaveValue("105");
  await client.invalidateQueries({ queryKey: ["exercise-targets", "a"] });
  expect(screen.getByRole("dialog")).toBeInTheDocument();
});
