import { afterEach, describe, expect, it, vi } from "vitest";
import {
  beginExerciseGoalEdit,
  getExerciseGoalSummary,
  saveExerciseGoalEdit,
} from "./exercise-goals";
import { clearCurrentDeviceAccountState } from "@/features/account/utils/current-device-state";
import {
  clearDemoData,
  createWorkout,
  deleteExercise,
  getAllExercises,
  initializeDemoData,
} from "@/lib/demo-data/storage";

const a = { kind: "account", id: "a" } as const;
const b = { kind: "account", id: "b" } as const;
const demo = { kind: "demo" } as const;
const exercise = { exerciseId: 12 };
function save(
  scope: typeof a | typeof b | typeof demo,
  lookup: { exerciseId: number },
  amount: string,
  unit: "lb" | "kg",
) {
  const edit = beginExerciseGoalEdit(scope, lookup, unit);
  if (!edit) throw new Error("editor unavailable");
  expect(
    saveExerciseGoalEdit(scope, lookup, edit, {
      weight: amount,
      reps: "5",
      frequency: "2",
    }),
  ).toBe("ok");
}

describe("exercise goal persistence", () => {
  afterEach(() => localStorage.clear());

  it("isolates accounts and leaves ownerless bytes untouched through account deletion", () => {
    const legacy = '{"id:12":{"targetWeight":225}}';
    localStorage.setItem("fittrack-exercise-goals-v1", legacy);
    expect(getExerciseGoalSummary(a, exercise)).toBeNull();
    save(a, exercise, "100.00", "kg");
    save(b, exercise, "225", "lb");
    expect(beginExerciseGoalEdit(a, { exerciseId: 13 })?.unit).toBe("kg");
    expect(beginExerciseGoalEdit(b, { exerciseId: 13 })?.unit).toBe("lb");
    expect(getExerciseGoalSummary(a, exercise)).toBe(
      "100.00 kg • 5 reps • 2x / week",
    );
    expect(getExerciseGoalSummary(b, exercise)).toBe(
      "225 lb • 5 reps • 2x / week",
    );
    clearCurrentDeviceAccountState("a");
    expect(getExerciseGoalSummary(a, exercise)).toBeNull();
    expect(getExerciseGoalSummary(b, exercise)).toBe(
      "225 lb • 5 reps • 2x / week",
    );
    expect(localStorage.getItem("fittrack-exercise-goals-v1")).toBe(legacy);
  });

  it("keeps the previous goal and preferred unit when the second storage write fails", () => {
    save(a, exercise, "20", "kg");
    const edit = beginExerciseGoalEdit(a, exercise, "lb");
    if (!edit) throw new Error("editor unavailable");
    const write = Storage.prototype.setItem;
    const spy = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementationOnce(function (this: Storage, key, value) {
        write.call(this, key, value);
      })
      .mockImplementationOnce(() => {
        throw new DOMException("full", "QuotaExceededError");
      });
    try {
      expect(
        saveExerciseGoalEdit(a, exercise, edit, {
          weight: "60",
          reps: "",
          frequency: "",
        }),
      ).toBe("storage-error");
    } finally {
      spy.mockRestore();
    }
    expect(beginExerciseGoalEdit(a, { exerciseId: 13 })?.unit).toBe("kg");
    expect(getExerciseGoalSummary(a, exercise)).toBe(
      "20 kg • 5 reps • 2x / week",
    );
  });

  it("converts only the preview, preserving the exact original when another field changes", () => {
    save(a, exercise, "100.00", "kg");
    const edit = beginExerciseGoalEdit(a, exercise, "lb");
    expect(edit?.weight).toBe("220.462");
    if (!edit) throw new Error("editor unavailable");
    expect(
      saveExerciseGoalEdit(a, exercise, edit, {
        weight: edit.weight,
        reps: "6",
        frequency: "2",
      }),
    ).toBe("ok");
    expect(getExerciseGoalSummary(a, exercise)).toBe(
      "220.462 lb • 6 reps • 2x / week",
    );
    expect(beginExerciseGoalEdit(a, exercise, "kg")?.weight).toBe("100.00");
  });

  it("rejects an empty editor after its account is deleted", () => {
    const edit = beginExerciseGoalEdit(a, exercise, "lb");
    if (!edit) throw new Error("editor unavailable");
    clearCurrentDeviceAccountState("a");
    expect(
      saveExerciseGoalEdit(a, exercise, edit, {
        weight: "45",
        reps: "",
        frequency: "",
      }),
    ).toBe("stale");
    expect(getExerciseGoalSummary(a, exercise)).toBeNull();
  });

  it("rejects stale snapshots and identity switches", () => {
    const edit = beginExerciseGoalEdit(a, exercise, "lb");
    if (!edit) throw new Error("editor unavailable");
    save(a, exercise, "20", "lb");
    const fields = { weight: "30", reps: "", frequency: "" };
    expect(saveExerciseGoalEdit(a, exercise, edit, fields)).toBe("stale");
    expect(saveExerciseGoalEdit(b, exercise, edit, fields)).toBe("stale");
    expect(getExerciseGoalSummary(b, exercise)).toBeNull();
  });

  it("does not reuse a deleted demo exercise's goal or its editor", () => {
    initializeDemoData();
    const initial = getAllExercises();
    const last = initial.reduce((a, b) => (a.id > b.id ? a : b));
    const displayedDemo = { kind: "demo", identity: last.goal_id } as const;
    save(displayedDemo, { exerciseId: last.id }, "75", "kg");
    const edit = beginExerciseGoalEdit(
      displayedDemo,
      { exerciseId: last.id },
      "kg",
    );
    if (!edit) throw new Error("editor unavailable");
    expect(deleteExercise(last.id)).toBe(true);
    createWorkout({
      date: "2026-01-01",
      exercises: [{ name: "New demo exercise", sets: [] }],
    });
    const replacement = getAllExercises().find(
      (item) => item.name === "New demo exercise",
    );
    expect(replacement?.id).toBe(last.id);
    if (!replacement) throw new Error("replacement missing");
    const replacementScope = {
      kind: "demo",
      identity: replacement.goal_id,
    } as const;
    save(replacementScope, { exerciseId: last.id }, "90", "kg");
    expect(
      getExerciseGoalSummary(replacementScope, { exerciseId: last.id }),
    ).toBe("90 kg • 5 reps • 2x / week");
    expect(
      getExerciseGoalSummary(displayedDemo, { exerciseId: last.id }),
    ).toBeNull();
    expect(
      beginExerciseGoalEdit(displayedDemo, { exerciseId: last.id }, "kg"),
    ).toBeNull();
    expect(
      saveExerciseGoalEdit(displayedDemo, { exerciseId: last.id }, edit, {
        weight: "80",
        reps: "",
        frequency: "",
      }),
    ).toBe("stale");
    clearDemoData();
  });
});
