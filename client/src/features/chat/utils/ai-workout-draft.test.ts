import { describe, expect, it } from "vitest";
import type { AIWorkoutDraft } from "@/features/chat/api/ai-chat";
import { toWorkoutFormDraft } from "@/features/chat/utils/ai-workout-draft";

describe("ai workout draft import", () => {
  it("preserves catalog, absent weight and zero weight without aliasing the chat draft", () => {
    const draft: AIWorkoutDraft = {
      date: "2026-04-14T19:30:00-07:00",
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
    const imported = toWorkoutFormDraft(draft);
    expect(imported?.date).toBe(draft.date);
    expect(imported?.dateIntent).toEqual({
      kind: "calendar",
      date: "2026-04-14",
    });
    expect(imported?.exercises).toStrictEqual(draft.exercises);
    const editable = imported?.exercises[0];
    const editableSet = editable?.sets[1];
    if (!editable || !editableSet) throw new Error("expected imported set");
    editable.name = "Edited pushups";
    editableSet.reps = 12;
    expect(draft.exercises[0]?.name).toBe("Pushups");
    expect(draft.exercises[0]?.sets[1]?.reps).toBe(8);
  });
});
