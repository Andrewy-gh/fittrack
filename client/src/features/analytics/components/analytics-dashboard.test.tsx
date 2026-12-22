import { fireEvent, render, screen } from "@testing-library/react";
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
    { view: "guest", isDemoMode: true },
    { view: "signed-in", isDemoMode: false },
  ])(
    "shows singular and plural streak units in the $view view",
    ({ isDemoMode }) => {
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
              days: ["2026-10-05", "2026-10-12", "2026-10-26"].map((date) => ({
                date,
                workouts: [
                  { id: Number(date.slice(-2)), time: `${date}T12:00:00Z` },
                ],
              })),
            }}
          />,
        );

        expect(
          screen.getByText("Current Streak").closest('[data-slot="card"]'),
        ).toHaveTextContent("1 week");
        expect(
          screen.getByText("Longest Streak").closest('[data-slot="card"]'),
        ).toHaveTextContent("2 weeks");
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
