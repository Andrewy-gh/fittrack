import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { AnalyticsDashboard } from "./analytics-dashboard";

vi.mock("@/components/generic-combobox", () => ({
  GenericCombobox: ({
    onChange,
  }: {
    onChange: (value: { id: number }) => void;
  }) => <button onClick={() => onChange({ id: 2 })}>Exercise selector</button>,
}));

vi.mock("@/features/analytics/components/workout-volume-chart", () => ({
  WorkoutVolumeChart: () => <div>Workout volume</div>,
}));

vi.mock("@/features/exercises/components/exercise-metric-charts", () => ({
  ExerciseMetricCharts: () => <div>Session metrics</div>,
}));

vi.mock("@/features/workouts/components/workout-contribution-graph", () => ({
  WorkoutContributionGraph: () => <div>Workout trends</div>,
}));

const benchPress = {
  id: 1,
  name: "Bench press",
  created_at: "2026-08-21T00:00:00Z",
  updated_at: "2026-08-21T00:00:00Z",
  catalog_id: null,
  historical_1rm: null,
  historical_1rm_source_workout_id: null,
  historical_1rm_updated_at: null,
  user_id: "user-1",
};

const exercises = [benchPress, { ...benchPress, id: 2, name: "Squat" }];

describe("AnalyticsDashboard", () => {
  it.each([
    {
      scenario: "guest with a streak below their best",
      isDemoMode: true,
      dates: ["2026-10-05", "2026-10-12", "2026-10-26"],
      workouts: "1 workout",
      streak: "1 week",
      best: "Best: 2 weeks",
    },
    {
      scenario: "signed-in user tied with their best",
      isDemoMode: false,
      dates: ["2026-10-19", "2026-10-26", "2026-10-26"],
      workouts: "2 workouts",
      streak: "2 weeks",
      best: "Your best yet",
    },
    {
      scenario: "signed-in user with a one-week historical best",
      isDemoMode: false,
      dates: ["2026-10-12"],
      workouts: "0 workouts",
      streak: "0 weeks",
      best: "Best: 1 week",
    },
    {
      scenario: "guest with no workouts yet",
      isDemoMode: true,
      dates: [],
      workouts: "0 workouts",
      streak: "0 weeks",
      best: "Best: 0 weeks",
    },
  ])(
    "shows the week and streak cards for a $scenario",
    ({ isDemoMode, dates, workouts, streak, best }) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(2026, 9, 27, 12));
      try {
        render(
          <AnalyticsDashboard
            isLoadingExercises={false}
            exercises={exercises}
            onSelectExercise={() => {}}
            isLoadingDetails={false}
            isDemoMode={isDemoMode}
            userId={isDemoMode ? undefined : "user-1"}
            workoutContributionData={{
              days: [...new Set(dates)].map((date) => ({
                date,
                count: dates.filter((day) => day === date).length,
              })),
            }}
          />,
        );

        const weekCard = screen
          .getByText("This Week")
          .closest('[data-slot="card"]');
        const streakCard = screen
          .getByText("Streak")
          .closest('[data-slot="card"]');
        if (
          !(weekCard instanceof HTMLElement) ||
          !(streakCard instanceof HTMLElement)
        ) {
          throw new Error("Expected week and streak summary cards");
        }
        expect(
          within(weekCard).getByText(
            (_, element) => element?.textContent === workouts,
          ),
        ).toBeVisible();
        expect(
          within(streakCard).getByText(
            (_, element) => element?.textContent === streak,
          ),
        ).toBeVisible();
        expect(within(streakCard).getByText(best)).toBeVisible();
        if (best === "Your best yet") {
          expect(
            within(streakCard).queryByText(/^Best:/),
          ).not.toBeInTheDocument();
        } else {
          expect(
            within(streakCard).queryByText("Your best yet"),
          ).not.toBeInTheDocument();
        }
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("restores the scroll position after changed exercise metrics load", () => {
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    vi.spyOn(window, "scrollX", "get").mockReturnValue(12);
    vi.spyOn(window, "scrollY", "get").mockReturnValue(480);

    const { rerender } = render(
      <AnalyticsDashboard
        isLoadingExercises={false}
        exercises={exercises}
        selectedExerciseId={1}
        onSelectExercise={vi.fn()}
        isLoadingDetails={false}
        isDemoMode={false}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Exercise selector" }));
    rerender(
      <AnalyticsDashboard
        isLoadingExercises={false}
        exercises={exercises}
        selectedExerciseId={2}
        onSelectExercise={vi.fn()}
        isLoadingDetails={false}
        isDemoMode={false}
      />,
    );

    expect(scrollTo).toHaveBeenCalledWith({
      left: 12,
      top: 480,
      behavior: "auto",
    });
  });
});
