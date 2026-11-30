import { describe, expect, it } from "vitest";
import type { AIWorkoutDraft } from "@/features/chat/api/ai-chat";
import { toWorkoutFormDraft } from "./ai-workout-draft";

describe("ai workout draft import", () => {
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

  it("does not import unsupported recommendation context", () => {
    expect(
      toWorkoutFormDraft({ ...draft, unsupportedRecommendations: true }),
    ).toBeNull();
  });

  it("keeps catalog, missing and zero weight, and leaves the original suggestion unchanged", () => {
    const imported = toWorkoutFormDraft(draft);
    expect(imported?.date).toBe(draft.date);
    expect(imported?.exercises).toStrictEqual(draft.exercises);
    const exercise = imported?.exercises[0];
    const set = exercise?.sets[1];
    if (!exercise || !set) throw new Error("expected imported set");
    exercise.name = "Edited pushups";
    set.reps = 12;
    expect(draft.exercises[0]?.name).toBe("Pushups");
    expect(draft.exercises[0]?.sets[1]?.reps).toBe(8);
  });
});
