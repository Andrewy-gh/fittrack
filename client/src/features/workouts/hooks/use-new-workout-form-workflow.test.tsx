import { useField } from "@tanstack/react-form";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkoutNewWorkoutContextResponse } from "@/client";
import {
  createWorkoutDraftStorage,
  lunaWorkoutDraftStorage,
  type LunaWorkoutDraft,
  type WorkoutDraftStorage,
} from "@/lib/local-storage";
import { toWorkoutFormDraft } from "@/features/chat/utils/ai-workout-draft";
import { featureFlags } from "@/lib/feature-flags";
import {
  initializeDemoData,
  getAllExercises,
  deleteExercise,
  createWorkout,
} from "@/lib/demo-data/storage";
import {
  beginExerciseGoalEdit,
  saveExerciseGoalEdit,
} from "@/features/exercises/utils/exercise-goals";

vi.mock("@/lib/feature-flags", () => ({
  featureFlags: { trainingGuidance: false },
}));

const {
  mockApiMutateAsync,
  mockDemoMutateAsync,
  mockFetchQuery,
  mockNavigate,
  mockToastSuccess,
  mockToastError,
  mockPostLunaDraftLog,
  mockInvalidateTrainingData,
  session,
} = vi.hoisted(() => ({
  mockApiMutateAsync: vi.fn(),
  mockDemoMutateAsync: vi.fn(),
  mockFetchQuery: vi.fn(),
  mockNavigate: vi.fn(),
  mockToastSuccess: vi.fn(),
  mockToastError: vi.fn(),
  mockPostLunaDraftLog: vi.fn(),
  mockInvalidateTrainingData: vi.fn(),
  session: { id: "user-1" },
}));

vi.mock("@/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/client")>();
  return {
    ...actual,
    postAiConversationsByIdLatestWorkoutDraftLog: mockPostLunaDraftLog,
  };
});

vi.mock("@/features/workouts/api/training-data-cache", () => ({
  invalidateTrainingData: mockInvalidateTrainingData,
}));

vi.mock("@/stack", () => ({
  stackClientApp: { getUser: async () => ({ id: session.id }) },
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => mockNavigate,
  useRouter: () => ({ state: { location: { state: {}, search: {} } } }),
}));

vi.mock("@/features/workouts/api/workouts", () => ({
  useSaveWorkoutForUserMutation: (user: unknown) => ({
    mutateAsync: user ? mockApiMutateAsync : mockDemoMutateAsync,
  }),
}));

vi.mock("@/lib/api/api", () => ({
  queryClient: {
    fetchQuery: mockFetchQuery,
  },
}));

vi.mock("@/features/workouts/api/workout-query-options", () => ({
  getWorkoutByIdQueryOptions: (_user: unknown, workoutId: number) => ({
    queryKey: ["workout", workoutId],
  }),
}));

vi.mock("sonner", () => ({
  toast: {
    success: mockToastSuccess,
    error: mockToastError,
  },
}));

import { useNewWorkoutFormWorkflow } from "@/features/workouts/hooks/use-new-workout-form-workflow";

function createDraftStorage(
  loadValue: ReturnType<WorkoutDraftStorage["load"]> = null,
): WorkoutDraftStorage {
  return {
    save: vi.fn(),
    load: vi.fn(() => loadValue),
    clear: vi.fn(),
  };
}

const newWorkoutContext: WorkoutNewWorkoutContextResponse = {
  latestWorkoutNote: undefined,
  focusTemplates: [
    {
      date: "2026-06-12",
      focus: "Push",
      workoutId: 42,
    },
  ],
};

describe("useNewWorkoutFormWorkflow", () => {
  it.each([true, false])(
    "saves original chat text, edits and undo across reload (historical context: %s)",
    async (withContext) => {
      const entries = new Map<string, string>();
      const storage = createWorkoutDraftStorage({
        getItem: (key) => entries.get(key) ?? null,
        setItem: (key, value) => {
          entries.set(key, value);
        },
        removeItem: (key) => {
          entries.delete(key);
        },
      });
      const snapshot = {
        exerciseName: "Pushups",
        recommendation: {
          exerciseId: 77,
          readiness: "normal" as const,
          explanation: "Original context",
          policyVersion: "exercise-plan-v2",
          plan: { sets: 3, reps: 8, weight: null },
        },
      };
      const draft = {
        date: "2026-09-11T12:00:00-04:00",
        // Go's chat normalization preserves edge U+FEFF; ECMAScript trim does not.
        notes: "\uFEFFOriginal note\uFEFF",
        workoutFocus: "\uFEFFPush\uFEFF",
        exercises: [
          {
            name: "Pushups",
            catalog_id: "Pushups",
            sets: [{ reps: 8, setType: "working" as const }],
          },
        ],
        ...(withContext && { recommendations: [snapshot] }),
      };
      const original = structuredClone(draft);
      const expectedSubmission = {
        ...original,
        dateIntent: { kind: "calendar", date: "2026-09-11" },
      };
      const imported = toWorkoutFormDraft(draft);
      if (!imported) throw new Error("Expected an editable fixture");
      storage.save(imported, "user-1");
      expect(storage.load("user-2")).toBeNull();
      const mountWorkflow = () =>
        renderHook(() => {
          const workflow = useNewWorkoutFormWorkflow({
            user: {
              id: "user-1",
              displayName: "Owner",
              primaryEmail: null,
              profileImageUrl: null,
              signOut: async () => {},
            },
            // A different owned ID must not be substituted for snapshot 77.
            exercises: [{ id: 88, name: "Pushups" }],
            newWorkoutContext,
            draftStorage: storage,
          });
          const notes = useField({ form: workflow.form, name: "notes" });
          const focus = useField({ form: workflow.form, name: "workoutFocus" });
          return { ...workflow, notes, focus };
        });
      const { result, unmount } = mountWorkflow();
      if (withContext) {
        await act(async () => {
          result.current.recordRecommendation("Pushups", {
            ...snapshot.recommendation,
            exerciseId: 88,
            explanation: "Late response",
          });
        });
      }
      await act(async () => {
        await result.current.form.handleSubmit();
      });
      expect(mockApiMutateAsync.mock.calls.at(-1)?.[0].body).toEqual(
        expectedSubmission,
      );
      await act(async () => {
        // Removing the edge characters changes what is saved, even when the
        // visible words stay the same. Leave the other text field untouched.
        result.current.notes.handleChange("Original note");
      });
      await act(async () => {
        await result.current.form.handleSubmit();
      });
      expect(mockApiMutateAsync.mock.calls.at(-1)?.[0].body).toEqual({
        ...expectedSubmission,
        notes: "Original note",
        recommendations: undefined,
      });
      unmount();
      const reloaded = mountWorkflow();
      await act(async () => {
        await reloaded.result.current.form.handleSubmit();
      });
      expect(mockApiMutateAsync.mock.calls.at(-1)?.[0].body).toEqual({
        ...expectedSubmission,
        notes: "Original note",
        recommendations: undefined,
      });
      await act(async () => {
        reloaded.result.current.notes.handleChange(original.notes);
        reloaded.result.current.focus.handleChange(" Pull ");
      });
      await act(async () => {
        await reloaded.result.current.form.handleSubmit();
      });
      expect(mockApiMutateAsync.mock.calls.at(-1)?.[0].body).toEqual({
        ...expectedSubmission,
        workoutFocus: "Pull",
        recommendations: undefined,
      });
      await act(async () => {
        reloaded.result.current.focus.handleChange(original.workoutFocus);
        await reloaded.result.current.form.handleSubmit();
      });
      expect(mockApiMutateAsync.mock.calls.at(-1)?.[0].body).toEqual(
        expectedSubmission,
      );
      for (const changedExercises of [
        [{ ...draft.exercises[0], catalog_id: "Dumbbell_Bench_Press" }],
        [
          {
            ...draft.exercises[0],
            sets: [{ reps: 9, setType: "working" as const }],
          },
        ],
        [
          {
            ...draft.exercises[0],
            sets: [{ reps: 8, setType: "working" as const, weight: 0 }],
          },
        ],
      ]) {
        await act(async () => {
          reloaded.result.current.form.setFieldValue(
            "exercises",
            changedExercises,
          );
        });
        await act(async () => {
          await reloaded.result.current.form.handleSubmit();
        });
        expect(
          mockApiMutateAsync.mock.calls.at(-1)?.[0].body.recommendations,
        ).toBeUndefined();
        await act(async () => {
          reloaded.result.current.form.setFieldValue(
            "exercises",
            draft.exercises,
          );
        });
        await act(async () => {
          await reloaded.result.current.form.handleSubmit();
        });
        expect(
          mockApiMutateAsync.mock.calls.at(-1)?.[0].body.recommendations,
        ).toEqual(original.recommendations);
      }
      expect(draft).toEqual(original);
    },
  );
  it("does not show a replacement demo goal on stale workout rows or context", () => {
    initializeDemoData();
    const exercises = getAllExercises();
    const old = exercises.reduce((left, right) =>
      left.id > right.id ? left : right,
    );
    const { result } = renderHook(() =>
      useNewWorkoutFormWorkflow({
        user: null,
        exercises: [{ id: old.id, name: old.name, goalId: old.goal_id }],
        newWorkoutContext,
        draftStorage: createDraftStorage(),
      }),
    );
    expect(deleteExercise(old.id)).toBe(true);
    createWorkout({
      date: "2026-01-01",
      exercises: [{ name: "replacement", sets: [] }],
    });
    const replacement = getAllExercises().find(
      (item) => item.name === "replacement",
    );
    if (!replacement) throw new Error("missing replacement");
    expect(replacement.id).toBe(old.id);
    const scope = { kind: "demo", identity: replacement.goal_id } as const;
    const lookup = { exerciseId: replacement.id };
    const edit = beginExerciseGoalEdit(scope, lookup, "lb");
    if (!edit) throw new Error("goal editor unavailable");
    expect(
      saveExerciseGoalEdit(scope, lookup, edit, {
        weight: "90",
        reps: "",
        frequency: "",
      }),
    ).toBe("ok");
    expect(result.current.getExerciseGoalSummary(old.name)).toBeNull();
    localStorage.clear();
  });
  it("returns only the current account's goal for both workout goal surfaces", () => {
    const scope = { kind: "account", id: "goal-owner" } as const;
    const lookup = { exerciseId: 19 };
    const edit = beginExerciseGoalEdit(scope, lookup, "kg");
    if (!edit) throw new Error("goal editor unavailable");
    expect(
      saveExerciseGoalEdit(scope, lookup, edit, {
        weight: "25.00",
        reps: "",
        frequency: "",
      }),
    ).toBe("ok");
    const user = {
      id: "goal-owner",
      displayName: null,
      primaryEmail: null,
      profileImageUrl: null,
      signOut: async () => {},
    };
    type GoalInputs = Pick<
      Parameters<typeof useNewWorkoutFormWorkflow>[0],
      "user" | "targets"
    >;
    const initialProps: GoalInputs = { user };
    const { result, rerender } = renderHook(
      (inputs) =>
        useNewWorkoutFormWorkflow({
          ...inputs,
          exercises: [{ id: 19, name: "Press" }],
          newWorkoutContext,
          draftStorage: createDraftStorage(),
        }),
      { initialProps },
    );
    // Loading and failed account reads must not resurrect an old device goal.
    expect(result.current.getExerciseGoalSummary("Press")).toBeNull();
    rerender({ user, targets: [] });
    expect(result.current.getExerciseGoalSummary("Press")).toBe("25.00 kg");
    const saved = { exerciseId: 19, version: 1, unit: "kg", weight: 30 };
    rerender({ user, targets: [saved] });
    expect(result.current.getExerciseGoalSummary("Press")).toBe("30 kg");
    rerender({
      user,
      targets: [{ exerciseId: 19, version: 2, unit: "kg" }],
    });
    expect(result.current.getExerciseGoalSummary("Press")).toBeNull();
    rerender({ user, targets: undefined });
    expect(result.current.getExerciseGoalSummary("Press")).toBeNull();
    rerender({ user: { ...user, id: "other-account" }, targets: [] });
    expect(result.current.getExerciseGoalSummary("Press")).toBeNull();
    localStorage.clear();
  });
  it("records guidance without creating or overwriting actual sets and discards it on repeat", async () => {
    const draftStorage = createDraftStorage({
      date: "2026-09-11T12:00:00Z",
      exercises: [
        { name: "Press", sets: [{ reps: 5, weight: 50, setType: "working" }] },
      ],
    });
    const { result } = renderHook(() =>
      useNewWorkoutFormWorkflow({
        user: null,
        exercises: [{ id: 1, name: "Press" }],
        newWorkoutContext,
        draftStorage,
      }),
    );
    const actualSets = structuredClone(
      result.current.form.state.values.exercises,
    );
    await act(async () => {
      result.current.recordRecommendation("Press", {
        exerciseId: 1,
        readiness: "sluggish",
        plan: { sets: 2, reps: 6, weight: 50 },
        explanation: "Reduced work",
        policyVersion: "exercise-plan-v2",
      });
    });
    expect(result.current.form.state.values.exercises).toEqual(actualSets);
    expect(result.current.form.state.values.recommendations).toMatchObject([
      {
        recommendation: { readiness: "sluggish", plan: { sets: 2, reps: 6 } },
      },
    ]);
    await act(async () => {
      await result.current.form.handleSubmit();
    });
    expect(mockDemoMutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({
          exercises: actualSets,
          recommendations: expect.arrayContaining([
            expect.objectContaining({ exerciseName: "Press" }),
          ]),
        }),
      }),
      expect.anything(),
    );
    mockFetchQuery.mockResolvedValue({ sets: [], recommendations: [] });
    await act(async () => {
      await result.current.repeatWorkout(42);
    });
    await act(async () => {
      await result.current.replaceDraftWithPendingTemplate();
    });
    expect(result.current.form.state.values.recommendations).toMatchObject([
      { recommendation: { readiness: "sluggish" } },
    ]);
    expect(result.current.form.state.values.exercises).toEqual(actualSets);
    expect(mockToastError).toHaveBeenCalledWith(
      "This workout has no exercises to repeat.",
    );
  });
  beforeEach(() => {
    featureFlags.trainingGuidance = false;
    session.id = "user-1";
    mockApiMutateAsync.mockReset();
    mockDemoMutateAsync.mockReset();
    mockFetchQuery.mockReset();
    mockNavigate.mockReset();
    mockToastSuccess.mockReset();
    mockToastError.mockReset();
    mockPostLunaDraftLog.mockReset();
    mockInvalidateTrainingData.mockReset();
    mockInvalidateTrainingData.mockResolvedValue(undefined);
    localStorage.clear();
  });

  it.each([false, true])(
    "saves an authenticated workout with training guidance enabled=%s",
    async (enabled) => {
      featureFlags.trainingGuidance = enabled;
      const draftStorage = createDraftStorage({
        date: "2026-08-12T12:00:00Z",
        exercises: [
          {
            name: "New press",
            sets: [{ reps: 5, weight: 50, setType: "working" }],
          },
        ],
      });
      mockFetchQuery.mockResolvedValue([
        { id: 1, name: "Alphabetical first" },
        { id: 9, name: "New press" },
      ]);
      mockApiMutateAsync.mockImplementation(async (_variables, options) => {
        options.onSuccess();
      });

      const { result } = renderHook(() =>
        useNewWorkoutFormWorkflow({
          user: { id: "user-1" } as any,
          exercises: [],
          newWorkoutContext,
          draftStorage,
        }),
      );

      await act(async () => {
        await result.current.form.handleSubmit();
      });

      expect(mockApiMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          body: expect.objectContaining({
            notes: undefined,
            workoutFocus: undefined,
          }),
        }),
        expect.any(Object),
      );
      expect(mockDemoMutateAsync).not.toHaveBeenCalled();
      expect(draftStorage.clear).toHaveBeenCalledWith("user-1");
      expect(mockNavigate).toHaveBeenCalledWith({ search: {} });
      if (!enabled) {
        expect(mockToastSuccess).toHaveBeenCalledWith(
          "Workout saved successfully",
        );
        return;
      }
      expect(mockToastSuccess).toHaveBeenCalledWith(
        "Workout saved successfully",
        {
          action: { label: "View assessment", onClick: expect.any(Function) },
        },
      );
      session.id = "other-user";
      await act(async () => {
        await mockToastSuccess.mock.calls[0][1].action.onClick();
      });
      expect(mockFetchQuery).not.toHaveBeenCalled();
      expect(mockToastError).toHaveBeenCalled();
      session.id = "user-1";
      await act(async () => {
        await mockToastSuccess.mock.calls[0][1].action.onClick();
      });
      expect(mockNavigate).toHaveBeenCalledWith({
        to: "/analytics",
        hash: "training-assessment",
        search: { exerciseId: 9, assessmentWeek: "2026-08-10" },
      });
    },
  );

  it("asks before replacing an existing draft with a focus-area template", async () => {
    const draftStorage = createDraftStorage({
      date: "2026-06-13T10:00:00.000Z",
      notes: "Keep this",
      exercises: [],
      workoutFocus: "",
    });
    mockFetchQuery.mockResolvedValue({
      recommendations: [],
      sets: [
        {
          exercise_id: 1,
          exercise_name: "Bench Press",
          exercise_order: 0,
          reps: 5,
          set_id: 10,
          set_order: 0,
          set_type: "working",
          volume: 500,
          weight: 100,
          workout_date: "2026-06-12",
          workout_id: 42,
          workout_notes: "",
          workout_focus: "Push",
        },
      ],
    });

    const { result } = renderHook(() =>
      useNewWorkoutFormWorkflow({
        user: null,
        exercises: [{ id: 1, name: "Bench Press" }],
        newWorkoutContext,
        draftStorage,
      }),
    );

    await act(async () => {
      await result.current.repeatWorkout(42);
    });

    expect(result.current.pendingTemplateWorkoutId).toBe(42);
    expect(mockFetchQuery).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.replaceDraftWithPendingTemplate();
    });

    expect(draftStorage.save).toHaveBeenCalledWith(
      expect.objectContaining({
        workoutFocus: "Push",
        exercises: [
          {
            name: "Bench Press",
            sets: [{ reps: 5, setType: "working", weight: 100 }],
          },
        ],
      }),
      undefined,
    );
    expect(mockNavigate).toHaveBeenCalledWith({ search: {} });
    expect(mockToastSuccess).toHaveBeenCalledWith("Loaded workout structure");
  });

  it("clears the current draft and closes the clear dialog", () => {
    const draftStorage = createDraftStorage();
    const { result } = renderHook(() =>
      useNewWorkoutFormWorkflow({
        user: null,
        exercises: [],
        newWorkoutContext,
        draftStorage,
      }),
    );

    act(() => {
      result.current.setIsClearDialogOpen(true);
    });
    act(() => {
      result.current.clearForm();
    });

    expect(draftStorage.clear).toHaveBeenCalledWith(undefined);
    expect(mockNavigate).toHaveBeenCalledWith({ search: {} });
    expect(result.current.isClearDialogOpen).toBe(false);
  });

  it("preserves a newer completed set when the earlier save returns", async () => {
    const storage = createWorkoutDraftStorage(localStorage);
    const initial = {
      date: "2026-12-01T12:00:00Z",
      exercises: [
        {
          name: "Press",
          sets: [{ reps: 5, weight: 90, setType: "working" as const }],
        },
      ],
    };
    storage.save(initial, "user-1");
    mockApiMutateAsync.mockImplementation(async (_body, options) => {
      storage.save(
        {
          ...initial,
          exercises: [
            {
              name: "Press",
              sets: [
                ...initial.exercises[0]!.sets,
                {
                  reps: 8,
                  weight: 90,
                  setType: "working",
                  timing: { kind: "lift", seconds: 30, restTargetSeconds: 90 },
                },
              ],
            },
          ],
        },
        "user-1",
      );
      options.onSuccess();
    });
    const { result } = renderHook(() =>
      useNewWorkoutFormWorkflow({
        user: { id: "user-1" } as any,
        exercises: [],
        newWorkoutContext,
        draftStorage: storage,
      }),
    );
    await act(async () => {
      await result.current.form.handleSubmit();
    });
    expect(storage.load("user-1")?.exercises[0]?.sets[1]?.timing?.seconds).toBe(
      30,
    );
  });
  it("keeps the in-memory timer editable after a failed draft write", () => {
    const storage = createDraftStorage();
    storage.save = vi.fn(() => false);
    const { result } = renderHook(() =>
      useNewWorkoutFormWorkflow({
        user: null,
        exercises: [],
        newWorkoutContext,
        draftStorage: storage,
      }),
    );
    const clock = { origin: 1000, phase: { type: "ready" as const } };
    act(() => result.current.timer.change(clock));
    act(() => result.current.timer.change({ ...clock, pausedAt: 2000 }));
    expect(result.current.timer.clock?.pausedAt).toBe(2000);
    expect(mockToastError).toHaveBeenCalledWith(
      expect.stringContaining("store changes"),
    );
  });

  describe("Luna workout log and return state machine", () => {
    const lunaDraft: LunaWorkoutDraft = {
      conversationId: 77,
      sourceRunId: 12,
      workout: {
        date: "2026-09-11T12:00:00Z",
        workoutFocus: "Push",
        notes: "Luna draft",
        exercises: [
          {
            name: "Bench Press",
            sets: [{ reps: 5, weight: 100, setType: "working" }],
          },
        ],
      },
    };
    const lunaEditor = { userId: "user-1", draft: lunaDraft };
    const authUser = {
      id: "user-1",
      displayName: "Owner",
      primaryEmail: null,
      profileImageUrl: null,
      signOut: async () => {},
    };

    it("keeps draft on transient log failure, then logs, clears draft, and locks return on success", async () => {
      lunaWorkoutDraftStorage.save("user-1", lunaDraft);
      mockPostLunaDraftLog
        .mockRejectedValueOnce(new Error("network down"))
        .mockResolvedValueOnce({ data: { already_logged: false } });
      mockNavigate.mockResolvedValue(undefined);

      const { result } = renderHook(() =>
        useNewWorkoutFormWorkflow({
          user: authUser,
          exercises: [{ id: 1, name: "Bench Press" }],
          newWorkoutContext,
          draftStorage: createDraftStorage(),
          lunaEditor,
        }),
      );

      await act(async () => {
        await result.current.form.handleSubmit();
      });

      expect(mockPostLunaDraftLog).toHaveBeenCalledTimes(1);
      expect(mockInvalidateTrainingData).not.toHaveBeenCalled();
      expect(result.current.savedLunaWorkout).toBeNull();
      expect(lunaWorkoutDraftStorage.load("user-1")).not.toBeNull();
      expect(mockToastError).toHaveBeenCalledWith("network down");

      await act(async () => {
        await result.current.form.handleSubmit();
      });

      expect(mockPostLunaDraftLog).toHaveBeenCalledTimes(2);
      expect(mockInvalidateTrainingData).toHaveBeenCalledWith("user-1");
      expect(lunaWorkoutDraftStorage.load("user-1")).toBeNull();
      expect(mockToastSuccess).toHaveBeenCalledWith(
        "Workout saved successfully",
      );
      expect(mockNavigate).toHaveBeenCalledWith({
        to: "/chat",
        search: { conversationId: "77" },
        replace: true,
      });
      // When still mounted after navigation settles (e.g. superseded), allow return retry only.
      expect(result.current.savedLunaWorkout?.isReturning).toBe(false);

      // Late field change after logging must not resurrect the cleared draft.
      await act(async () => {
        result.current.form.setFieldValue("notes", "Late edit");
      });
      expect(lunaWorkoutDraftStorage.load("user-1")).toBeNull();
    });

    it("retries only navigation when returning to chat fails and never re-logs the workout", async () => {
      lunaWorkoutDraftStorage.save("user-1", lunaDraft);
      mockPostLunaDraftLog.mockResolvedValueOnce({
        data: { already_logged: false },
      });
      mockInvalidateTrainingData.mockRejectedValueOnce(
        new Error("cache refresh failed"),
      );
      mockNavigate
        .mockRejectedValueOnce(new Error("router busy"))
        .mockResolvedValueOnce(undefined);

      const { result } = renderHook(() =>
        useNewWorkoutFormWorkflow({
          user: authUser,
          exercises: [{ id: 1, name: "Bench Press" }],
          newWorkoutContext,
          draftStorage: createDraftStorage(),
          lunaEditor,
        }),
      );

      await act(async () => {
        await result.current.form.handleSubmit();
      });

      expect(mockPostLunaDraftLog).toHaveBeenCalledTimes(1);
      expect(mockInvalidateTrainingData).toHaveBeenCalledWith("user-1");
      expect(lunaWorkoutDraftStorage.load("user-1")).toBeNull();
      expect(result.current.savedLunaWorkout?.isReturning).toBe(false);
      expect(mockToastError).toHaveBeenCalledWith("router busy");

      // Re-submitting the form after logging must be a no-op.
      await act(async () => {
        await result.current.form.handleSubmit();
      });
      expect(mockPostLunaDraftLog).toHaveBeenCalledTimes(1);

      await act(async () => {
        await result.current.savedLunaWorkout?.returnToChat();
      });

      expect(mockPostLunaDraftLog).toHaveBeenCalledTimes(1);
      expect(mockNavigate).toHaveBeenCalledTimes(2);
      expect(result.current.savedLunaWorkout?.isReturning).toBe(false);
    });

    it("clears draft and stays terminal on 404/409 stale draft even if redirect fails", async () => {
      lunaWorkoutDraftStorage.save("user-1", lunaDraft);
      mockPostLunaDraftLog.mockRejectedValueOnce({
        status: 409,
        message: "conflict",
      });
      mockNavigate.mockRejectedValueOnce(new Error("nav error"));

      const { result } = renderHook(() =>
        useNewWorkoutFormWorkflow({
          user: authUser,
          exercises: [{ id: 1, name: "Bench Press" }],
          newWorkoutContext,
          draftStorage: createDraftStorage(),
          lunaEditor,
        }),
      );

      await act(async () => {
        await result.current.form.handleSubmit();
      });

      expect(mockPostLunaDraftLog).toHaveBeenCalledTimes(1);
      expect(mockInvalidateTrainingData).not.toHaveBeenCalled();
      expect(lunaWorkoutDraftStorage.load("user-1")).toBeNull();
      expect(result.current.savedLunaWorkout).toBeNull();
      expect(mockToastError).toHaveBeenCalledWith(
        "This Luna draft is no longer available. Open the latest draft from chat.",
      );
      expect(mockNavigate).toHaveBeenCalledWith({
        to: "/workouts",
        replace: true,
      });

      // Subsequent submit or edit must not re-log or re-save the stale draft.
      await act(async () => {
        result.current.form.setFieldValue("notes", "Should not save");
        await result.current.form.handleSubmit();
      });
      expect(mockPostLunaDraftLog).toHaveBeenCalledTimes(1);
      expect(lunaWorkoutDraftStorage.load("user-1")).toBeNull();
    });
  });
});
