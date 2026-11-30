import { describe, expect, it } from "vitest";
import type { AIWorkoutDraft } from "@/features/chat/api/ai-chat";
import { createWorkoutDraftStorage } from "@/lib/local-storage";
import { toWorkoutFormDraft } from "@/features/chat/utils/ai-workout-draft";
import { getInitialValues } from "@/features/workouts/components/form/form-options";

function createMemoryStorage() {
  const values = new Map<string, string>();

  return {
    getItem(key: string) {
      return values.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      values.set(key, value);
    },
    removeItem(key: string) {
      values.delete(key);
    },
  };
}

describe("ai workout draft import", () => {
  it("refuses to import unsupported recommendation context", () => {
    expect(
      toWorkoutFormDraft({
        date: "2026-04-21T12:00:00Z",
        exercises: [
          { name: "Pushups", sets: [{ reps: 8, setType: "working" }] },
        ],
        unsupportedRecommendations: true,
      }),
    ).toBeNull();
  });

  it("preserves catalog, absent weight and zero weight without aliasing the chat draft", () => {
    const draft: AIWorkoutDraft = {
      date: "2026-04-21T12:00:00-04:00",
      exercises: [
        {
          name: "Pushups",
          catalog_id: "Pushups",
          sets: [
            { reps: 5, setType: "warmup" },
            { reps: 8, setType: "working", weight: 0 },
          ],
        },
      ],
    };
    const storage = createWorkoutDraftStorage(createMemoryStorage());
    const imported = toWorkoutFormDraft(draft);
    if (!imported) throw new Error("expected an importable draft");
    storage.save(imported, "owner");
    expect(imported?.date).toBe(draft.date);
    expect(imported?.exercises).toStrictEqual(draft.exercises);
    expect(storage.load("owner")?.exercises).toEqual(draft.exercises);
    const editable = imported?.exercises[0];
    const editableSet = editable?.sets[1];
    if (!editable || !editableSet) throw new Error("expected imported set");
    editable.name = "Edited pushups";
    editableSet.reps = 12;
    expect(draft.exercises[0]?.name).toBe("Pushups");
    expect(draft.exercises[0]?.sets[1]?.reps).toBe(8);
  });

  it("feeds the imported ai draft into the /workouts/new initialization path", () => {
    const storage = createMemoryStorage();
    const draftStorage = createWorkoutDraftStorage(storage);

    const draft = toWorkoutFormDraft({
      date: "2026-04-21T12:00:00Z",
      notes: "Use straps if grip fades",
      workoutFocus: "back",
      exercises: [
        {
          name: "Pushups",
          catalog_id: "Pushups",
          sets: [{ reps: 12, setType: "working", weight: 120 }],
        },
      ],
    });
    if (!draft) throw new Error("expected an importable draft");
    draftStorage.save(draft, "user-123");

    expect(getInitialValues("user-123", draftStorage).draft).toMatchObject({
      date: "2026-04-21T12:00:00Z",
      notes: "Use straps if grip fades",
      workoutFocus: "back",
      exercises: [
        {
          name: "Pushups",
          catalog_id: "Pushups",
          sets: [{ reps: 12, setType: "working", weight: 120 }],
        },
      ],
    });
  });
});
