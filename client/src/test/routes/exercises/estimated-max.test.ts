import { afterEach, describe, expect, it } from "vitest";
import cases from "@/features/exercises/__fixtures__/estimated-max.json";
import { resolveBestE1rmForDisplay } from "@/features/exercises/components/exercise-historical-1rm";
import { computeDemoMetricsHistory } from "@/features/exercises/utils/metrics-history";
import {
  getDemoExerciseHistorical1Rm,
  recomputeDemoExerciseHistorical1Rm,
} from "@/lib/demo-data/historical-1rm";
import {
  createWorkout,
  getAllExercises,
  getExerciseDetail,
} from "@/lib/demo-data/storage";

afterEach(() => localStorage.clear());

// The server's SQL and Go tests read the same cases, so demo mode, the app and
// connected assistants cannot drift apart.
describe("estimated max matches the shared cases", () => {
  it.each(cases)("$name", ({ name, sets, best, average }) => {
    localStorage.clear();
    createWorkout({
      date: "2026-02-10T10:00:00Z",
      exercises: [
        {
          name,
          sets: sets.map((set) => ({
            ...set,
            setType: set.setType === "warmup" ? "warmup" : "working",
          })),
        },
      ],
    });
    const exercise = getAllExercises().find((item) => item.name === name);
    if (!exercise) throw new Error("Missing saved exercise");
    const detail = getExerciseDetail(exercise.id);

    expect(detail.exercise.best_e1rm).toBeCloseTo(best, 2);
    expect(
      getDemoExerciseHistorical1Rm(exercise.id)?.historical_1rm,
    ).toBeCloseTo(best, 2);
    expect(
      recomputeDemoExerciseHistorical1Rm(exercise.id)?.historical_1rm,
    ).toBeCloseTo(best, 2);
    expect(
      resolveBestE1rmForDisplay({
        isDemoMode: true,
        apiBestE1RM: null,
        exerciseSets: detail.sets,
      }).best,
    ).toBeCloseTo(best, 2);

    const [session] = computeDemoMetricsHistory(detail.sets);
    expect(session?.session_best_e1rm).toBeCloseTo(best, 2);
    expect(session?.session_avg_e1rm).toBeCloseTo(average, 2);
  });
});
