import { fireEvent, render, screen } from "@testing-library/react";
import { format, parseISO } from "date-fns";
import { expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { WorkoutContributionGraph } from "./workout-contribution-graph";

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("@/hooks/use-media-query", () => ({ useMediaQuery: () => false }));

it("shows a clock time only for workouts saved with one", () => {
  const time = "2026-03-12T17:30:00Z";
  const calendar = { kind: "calendar" as const, date: "2026-03-12" };
  render(
    <TooltipProvider>
      <WorkoutContributionGraph
        data={{
          days: [
            {
              date: "2026-03-12",
              count: 3,
              level: 1,
              workouts: [
                {
                  id: 1,
                  time: "2026-03-12T08:15:00Z",
                  focus: "Push",
                  dateIntent: calendar,
                },
                {
                  id: 2,
                  time: "2026-03-12T08:15:00Z",
                  dateIntent: calendar,
                },
                {
                  id: 3,
                  time,
                  focus: "Legs",
                  dateIntent: { kind: "instant" },
                },
              ],
            },
          ],
        }}
      />
    </TooltipProvider>,
  );

  fireEvent.click(screen.getByRole("button", { name: /Mar 12, 2026/ }));

  const instantTime = format(parseISO(time), "h:mm a");
  expect(
    screen
      .getAllByRole("button")
      .map((button) => button.textContent)
      .filter(Boolean),
  ).toEqual(["Push", "Workout", `${instantTime}Legs`]);
});
