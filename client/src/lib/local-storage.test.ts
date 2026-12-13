import { describe, expect, it } from "vitest";
import { createWorkoutDraftStorage, type StorageLike } from "./local-storage";

function createMemoryStorage(
  initialEntries: Record<string, string> = {},
): StorageLike {
  const store = new Map(Object.entries(initialEntries));

  return {
    getItem(key) {
      return store.get(key) ?? null;
    },
    setItem(key, value) {
      store.set(key, value);
    },
    removeItem(key) {
      store.delete(key);
    },
  };
}

describe("workoutDraftStorage", () => {
  it("retains catalog identity on reload alongside custom and legacy exercises", () => {
    const storage = createMemoryStorage();
    const draft = {
      date: "2026-10-08T12:00:00Z",
      exercises: [
        {
          name: "My pushups",
          catalog_id: "Pushups",
          sets: [{ reps: 10, setType: "working" as const }],
        },
        {
          name: "Custom movement",
          sets: [{ reps: 5, setType: "working" as const }],
        },
      ],
    };
    createWorkoutDraftStorage(storage).save(draft, "owner");
    const reloaded = createWorkoutDraftStorage(storage).load("owner");
    expect(reloaded?.exercises).toEqual(draft.exercises);
    if (!reloaded) throw new Error("Expected readable draft");
    createWorkoutDraftStorage(storage).save(reloaded, "owner");
    expect(createWorkoutDraftStorage(storage).load("owner")?.exercises).toEqual(
      draft.exercises,
    );
  });
  it("preserves recommendation snapshots separately from sets and isolates them by account", () => {
    const draftStorage = createWorkoutDraftStorage(createMemoryStorage());
    const recommendations = [
      {
        exerciseName: "Press",
        recommendation: {
          exerciseId: 1,
          readiness: "sluggish",
          plan: { sets: 2, reps: 6, weight: 50 },
          explanation: "Reduced work",
          policyVersion: "exercise-plan-v2",
        },
      },
    ];
    draftStorage.save(
      {
        date: "2026-09-11T12:00:00Z",
        exercises: [{ name: "Press", sets: [] }],
        recommendations,
      },
      "user-a",
    );
    expect(draftStorage.load("user-a")?.recommendations).toEqual(
      recommendations,
    );
    expect(draftStorage.load("user-a")?.exercises[0]?.sets).toEqual([]);
    expect(draftStorage.load("user-b")).toBeNull();
  });

  it("drops malformed guidance without discarding actual workout data", () => {
    const storage = createMemoryStorage({
      "workout-entry-form-data-user-a": JSON.stringify({
        date: "2026-09-11T12:00:00Z",
        exercises: [{ name: "Press", sets: [{ reps: 5, setType: "working" }] }],
        recommendations: [{ invalid: true }],
      }),
    });
    const loaded = createWorkoutDraftStorage(storage).load("user-a");
    expect(loaded?.exercises[0]?.sets).toEqual([
      { reps: 5, setType: "working" },
    ]);
    expect(loaded?.recommendations).toEqual([]);
  });
  it("clears drafts from the injected storage backend", () => {
    const storage = createMemoryStorage();
    const draftStorage = createWorkoutDraftStorage(storage);

    draftStorage.save(
      {
        date: "2026-03-24T10:30:00.000Z",
        notes: "To delete",
        workoutFocus: "",
        exercises: [],
      },
      "user-123",
    );
    draftStorage.clear("user-123");

    expect(draftStorage.load("user-123")).toBeNull();
  });

  it("returns null for malformed stored JSON", () => {
    const storage = createMemoryStorage({
      "workout-entry-form-data-user-123": "{bad json",
    });
    const draftStorage = createWorkoutDraftStorage(storage);

    expect(draftStorage.load("user-123")).toBeNull();
  });

  it("returns null for structurally invalid stored drafts", () => {
    const storage = createMemoryStorage({
      "workout-entry-form-data-user-123": JSON.stringify({
        date: "2026-03-24T10:30:00.000Z",
        notes: "Bad draft",
        workoutFocus: "Upper",
        exercises: [
          {
            name: "Bench Press",
            sets: [{ reps: "5", setType: "working", weight: 185 }],
          },
        ],
      }),
    });
    const draftStorage = createWorkoutDraftStorage(storage);

    expect(draftStorage.load("user-123")).toBeNull();
  });
});
