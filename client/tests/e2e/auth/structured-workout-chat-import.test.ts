import { expect, test } from "@playwright/test";
import type {
  AichatSaveLatestWorkoutDraftResponse,
  WorkoutCreateWorkoutRequest,
  WorkoutWorkoutDetailResponse,
  WorkoutWorkoutResponse,
} from "../../../src/client/types.gen";
import {
  authStatePath,
  hasAuthState,
  seedLocalAIChatConversation,
} from "../helpers/local-e2e-auth";

test.describe("Authenticated - Structured workout chat import", () => {
  test.use({ storageState: authStatePath });

  test.beforeEach(() => {
    test.skip(
      !hasAuthState(),
      "Missing auth state. Enable local E2E auth or configure Stack bootstrap credentials for Playwright.",
    );
  });

  test("keeps Luna edits separate from the manual draft and logs once on Save", async ({
    page,
    baseURL,
  }, testInfo) => {
    test.skip(
      process.env.E2E_LOCAL_AUTH_ENABLED !== "true",
      "Uses synthetic chat and exercise fixtures in the isolated local E2E database",
    );
    for (const endpoint of [baseURL, process.env.E2E_LOCAL_AUTH_API_BASE_URL]) {
      expect(["127.0.0.1", "localhost", "[::1]"]).toContain(
        new URL(endpoint ?? "").hostname,
      );
    }
    const headers = {
      "x-fittrack-dev-e2e-user":
        process.env.E2E_LOCAL_AUTH_USER_ID ?? "local-e2e-user",
    };
    // The server validates that a snapshot belongs to the exercise being saved.
    const suffix = `${Date.now()}-${testInfo.workerIndex}`;
    const name = `Chat row ${suffix}`;
    const exercise = await page.request.post("/api/exercises", {
      headers,
      data: { name },
    });
    expect(exercise.ok()).toBeTruthy();
    const { id: exerciseId }: { id: number } = await exercise.json();
    expect(exerciseId).toBeGreaterThan(0);
    const notes = "\uFEFFKeep rest short\uFEFF";
    const focus = `\uFEFFStructured Pull Day ${suffix}\uFEFF`;
    const draft = {
      date: "2026-04-21T12:00:00Z",
      notes,
      workoutFocus: focus,
      exercises: [
        {
          name,
          sets: [
            { reps: 5, setType: "warmup" },
            { reps: 8, setType: "working", weight: 0 },
          ],
        },
      ],
      recommendations: [
        {
          exerciseName: name,
          recommendation: {
            exerciseId,
            readiness: "normal",
            explanation: "Synthetic historical context",
            policyVersion: "exercise-plan-v2",
            plan: { sets: 3, reps: 8, weight: null },
          },
        },
      ],
    } satisfies WorkoutCreateWorkoutRequest;
    const seeded = await seedLocalAIChatConversation({
      title: "Structured pull session",
      user_prompt: "Build me a 45 minute pull workout.",
      assistant_text: "I saved a structured pull workout draft.",
      latest_workout_draft: draft,
    });

    await page.goto("/workouts");
    await page.evaluate(
      ({ userId, date }) => {
        localStorage.setItem(
          `workout-entry-form-data-${userId}`,
          JSON.stringify({ date, notes: "My manual draft", exercises: [] }),
        );
      },
      { userId: headers["x-fittrack-dev-e2e-user"], date: draft.date },
    );
    await page.goto(`/chat?conversationId=${seeded.conversation_id}`);

    await expect(
      page.getByText("Build me a 45 minute pull workout.", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Workout draft", exact: true }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Open workout draft" }).click();
    await expect(
      page.getByRole("heading", { name: "Luna workout draft" }),
    ).toBeVisible();

    async function loggedWorkouts() {
      const list = await page.request.get("/api/workouts", { headers });
      expect(list.ok()).toBeTruthy();
      const rows: WorkoutWorkoutResponse[] = await list.json();
      return rows.filter((row) => row.workout_focus === focus);
    }
    expect(await loggedWorkouts()).toHaveLength(0);
    await page
      .getByRole("button", { name: `Edit ${name}`, exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name, exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Luna workout draft" }),
    ).toBeVisible();

    const eligible = page.getByText(
      /original recommendation context will be saved/i,
    );
    const edited = page.getByText(
      /original recommendation context will not be saved/i,
    );
    const notesCard = page.getByRole("button", { name: "Notes", exact: true });
    const dialog = page.getByRole("dialog", { name: "Notes" });
    const notesInput = dialog.getByRole("textbox", { name: "Notes" });
    await expect(eligible).toBeVisible();
    await notesCard.click();
    expect(await notesInput.inputValue()).toBe(notes);
    const editedNotes = "Rest 90 seconds";
    await notesInput.fill(editedNotes);
    await notesInput.press("Escape");
    await expect(edited).toBeVisible();

    await page.reload();
    await expect(edited).toBeVisible();
    await page.goto("/workouts");
    await page.getByRole("link", { name: /Resume manual workout/ }).click();
    await notesCard.click();
    expect(await notesInput.inputValue()).toBe("My manual draft");

    await page.goto("/workouts");
    await page.getByRole("button", { name: "2 open" }).click();
    await page.getByRole("link", { name: /Resume Luna workout draft/ }).click();
    await notesCard.click();
    expect(await notesInput.inputValue()).toBe(editedNotes);
    await notesInput.press("Escape");

    const logPath = `/api/ai/conversations/${seeded.conversation_id}/latest-workout-draft/log`;
    const save = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === logPath &&
        response.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Save", exact: true }).click();
    const logged = await save;
    expect(logged.ok()).toBeTruthy();
    const { workout_id: workoutId }: AichatSaveLatestWorkoutDraftResponse =
      await logged.json();
    expect(workoutId).toBeGreaterThan(0);
    const conversationId = String(seeded.conversation_id);
    await expect(page).toHaveURL((url) => {
      const value = url.searchParams.get("conversationId");
      return (
        url.pathname === "/chat" &&
        (value === conversationId || value === JSON.stringify(conversationId))
      );
    });
    await expect(
      page.getByRole("button", { name: "Open saved workout" }),
    ).toBeVisible();

    const replay = await page.request.post(logPath, {
      headers,
      data: { sourceRunId: null, workout: draft },
    });
    expect(replay.ok()).toBeTruthy();
    expect(await replay.json()).toMatchObject({
      already_logged: true,
      workout_id: workoutId,
    });
    expect((await loggedWorkouts()).map((row) => row.id)).toEqual([workoutId]);

    await page.getByRole("button", { name: "Open saved workout" }).click();
    await expect(page).toHaveURL(new RegExp(`/workouts/${workoutId}$`));
    const response = await page.request.get(`/api/workouts/${workoutId}`, {
      headers,
    });
    expect(response.ok()).toBeTruthy();
    const { recommendations, sets }: WorkoutWorkoutDetailResponse =
      await response.json();
    expect(recommendations ?? []).toEqual([]);
    expect(sets).toMatchObject([
      {
        exercise_id: exerciseId,
        workout_notes: editedNotes,
        set_type: "warmup",
        reps: 5,
      },
      {
        exercise_id: exerciseId,
        workout_notes: editedNotes,
        set_type: "working",
        reps: 8,
        weight: 0,
      },
    ]);
    expect(sets[0]?.weight).toBeUndefined();

    await page.goto("/workouts");
    await expect(
      page.getByRole("link", { name: /Resume Luna workout draft/ }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: /Resume manual workout/ }),
    ).toBeVisible();
  });
});
