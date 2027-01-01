import { requireEntry } from "@/test/require-entry";
import { expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  useLocation,
} from "@tanstack/react-router";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "@/lib/api/api";
import { ExerciseWorkoutCards } from "@/features/exercises/components/exercise-workout-cards";
import { RecentWorkoutsList } from "./recent-workouts-list";
import { WorkoutDetailEditable } from "./workout-detail";
import type {
  WorkoutWorkoutResponse,
  WorkoutWorkoutDetailResponse,
} from "@/client";

it("keeps a Los Angeles calendar workout on Nov 22 in Honolulu but keeps timestamp days for legacy and instant workouts", async () => {
  const originalZone = process.env.TZ;
  process.env.TZ = "Pacific/Honolulu";
  try {
    const timestamp = "2026-11-22T08:00:00Z";
    expect(new Date(timestamp).getDate()).toBe(21);
    const calendar = { kind: "calendar", date: "2026-11-22" } as const;
    const workouts: WorkoutWorkoutResponse[] = [
      { id: 1, workout_focus: "Calendar fixture", dateIntent: calendar },
      { id: 2, workout_focus: "Legacy fixture", dateIntent: null },
      {
        id: 3,
        workout_focus: "Instant fixture",
        dateIntent: { kind: "instant" } as const,
      },
    ].map((workout) => ({
      ...workout,
      date: timestamp,
      created_at: "2026-11-23T00:00:00Z",
      updated_at: timestamp,
      user_id: "owner",
    }));
    workouts.push({
      ...requireEntry(workouts[1]),
      id: 4,
      workout_focus: "Date-only fixture",
      date: "2026-11-22",
    });
    const detail: WorkoutWorkoutDetailResponse = {
      dateIntent: calendar,
      recommendations: [],
      sets: [
        {
          workout_id: 1,
          workout_date: timestamp,
          workout_notes: "Calendar note",
          exercise_id: 1,
          exercise_name: "Pushups",
          set_id: 1,
          reps: 5,
          set_type: "working",
          volume: 0,
        },
      ],
    };
    const root = createRootRoute();
    const layout = createRoute({
      getParentRoute: () => root,
      id: "_layout",
      beforeLoad: () => ({ user: null }),
    });
    const list = createRoute({
      getParentRoute: () => layout,
      path: "/workouts",
      component: () => (
        <>
          <RecentWorkoutsList workouts={workouts} />
          <section aria-label="Exercise history">
            <ExerciseWorkoutCards
              workouts={[
                {
                  workoutId: 1,
                  date: timestamp,
                  notes: null,
                  sets: [
                    { ...requireEntry(detail.sets[0]), dateIntent: calendar },
                  ],
                },
              ]}
            />
          </section>
        </>
      ),
    });
    const route = createRoute({
      getParentRoute: () => layout,
      path: "/workouts/$workoutId/",
      component: () => {
        const pathname = useLocation({
          select: (location) => location.pathname,
        });
        const id = Number(pathname.split("/").filter(Boolean).at(-1));
        return (
          <WorkoutDetailEditable
            workoutId={id}
            workout={detail.sets.map((set) => ({ ...set, workout_id: id }))}
            recommendations={detail.recommendations}
            dateIntent={
              workouts.find((workout) => workout.id === id)?.dateIntent
            }
          />
        );
      },
    });
    const router = createRouter({
      routeTree: root.addChildren([layout.addChildren([list, route])]),
      history: createMemoryHistory({ initialEntries: ["/workouts"] }),
    });
    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    await router.load();
    const calendarLink = await screen.findByRole("link", {
      name: /calendar fixture/i,
    });
    expect.soft(calendarLink).not.toHaveTextContent(/AM|PM/);
    const dateOnly = screen.getByRole("link", { name: /date-only fixture/i });
    expect(dateOnly).toHaveTextContent("Sun 11/22/2026");
    expect(dateOnly).not.toHaveTextContent(/AM|PM/);
    expect
      .soft(within(calendarLink).queryByText("Sun 11/22/2026"))
      .toBeVisible();
    expect(
      within(
        screen.getByRole("region", { name: "Exercise history" }),
      ).getByText("Sun 11/22/2026"),
    ).toBeVisible();
    for (const name of [/legacy fixture/i, /instant fixture/i]) {
      expect
        .soft(screen.getByRole("link", { name }))
        .toHaveTextContent("10:00 PM");
      expect(
        within(screen.getByRole("link", { name })).getByText("Sat 11/21/2026"),
      ).toBeVisible();
    }
    await router.navigate({
      to: "/workouts/$workoutId",
      params: { workoutId: 1 },
    });
    expect(await screen.findByText("Calendar note")).toBeVisible();
    expect(screen.queryByText(/\d+:\d+ (AM|PM)/)).toBeNull();
    expect
      .soft(screen.queryByRole("heading", { name: "Sun 11/22/2026" }))
      .toBeVisible();
    expect.soft(screen.queryAllByText("Sun 11/22/2026")).toHaveLength(2);
    for (const id of [2, 3]) {
      await router.navigate({
        to: "/workouts/$workoutId",
        params: { workoutId: id },
      });
      expect(
        await screen.findByRole("heading", { name: "Sat 11/21/2026" }),
      ).toBeVisible();
    }
  } finally {
    if (originalZone === undefined) delete process.env.TZ;
    else process.env.TZ = originalZone;
  }
});
