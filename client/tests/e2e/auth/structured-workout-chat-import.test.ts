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

  test("preserves stored chat text and recommendations through import, edit, reload and undo", async ({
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

    await page.goto(`/chat?conversationId=${seeded.conversation_id}`);

    await expect(
      page.getByText("Build me a 45 minute pull workout.", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Latest structured workout draft"),
    ).toBeVisible();

    await page.goto("/workouts/new");
    await page.getByRole("button", { name: "Notes", exact: true }).click();
    const manualNotes = page
      .getByRole("dialog", { name: "Notes" })
      .getByRole("textbox", { name: "Notes" });
    await manualNotes.fill("Keep this manual draft");
    await manualNotes.press("Escape");
    await page.goto(`/chat?conversationId=${seeded.conversation_id}`);

    await page
      .getByRole("button", { name: "Open workout draft", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Luna Workout Draft" }),
    ).toBeVisible();
    const lunaEditorURL = page.url();
    await page.goto("/workouts");
    await expect(
      page.getByRole("link", { name: "In Progress", exact: true }),
    ).toBeVisible();
    await page.getByRole("link", { name: "Luna Draft" }).click();
    await expect(page).toHaveURL(lunaEditorURL);
    const beforeSave = await page.request.get("/api/workouts", { headers });
    expect(beforeSave.ok()).toBeTruthy();
    expect(
      ((await beforeSave.json()) as WorkoutWorkoutResponse[]).filter(
        (row) => row.workout_focus === focus,
      ),
    ).toHaveLength(0);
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
    // Playwright text matchers normalize whitespace; read the actual value.
    expect(await notesInput.inputValue()).toBe(notes);
    await notesInput.fill("Keep rest short");
    await notesInput.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(edited).toBeVisible();

    const peer = await page.context().newPage();
    await peer.goto(lunaEditorURL);
    await expect(
      peer.getByText(/original recommendation context will not be saved/i),
    ).toBeVisible();

    await page.reload();
    await expect(edited).toBeVisible();
    await notesCard.click();
    expect(await notesInput.inputValue()).toBe("Keep rest short");
    await notesInput.fill(notes);
    await notesInput.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(eligible).toBeVisible();

    // Reopen only after the stale tab has tried to submit an older revision.
    await peer.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      peer.getByText("This Luna draft changed in another tab.", {
        exact: false,
      }),
    ).toBeVisible();
    await peer.reload();
    await expect(
      peer.getByText(/original recommendation context will be saved/i),
    ).toBeVisible();
    const logPath = `/api/ai/conversations/${seeded.conversation_id}/latest-workout-draft/log`;
    // Start both requests before releasing either to the server: the test
    // must exercise the server's idempotency, not the local revision guard.
    let arrivals = 0;
    let release: (() => void) | undefined;
    const bothArrived = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.context().route(`**${logPath}`, async (route) => {
      if (++arrivals === 2) release?.();
      await bothArrived;
      await route.continue();
    });
    const importSave = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === logPath &&
        response.request().method() === "POST",
    );
    const peerSave = peer.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === logPath &&
        response.request().method() === "POST",
    );
    await Promise.all([
      page.getByRole("button", { name: "Save", exact: true }).click(),
      peer.getByRole("button", { name: "Save", exact: true }).click(),
    ]);
    const savedResponses = await Promise.all([importSave, peerSave]);
    expect(savedResponses.every((response) => response.ok())).toBeTruthy();
    const [first, second]: AichatSaveLatestWorkoutDraftResponse[] =
      await Promise.all(savedResponses.map((response) => response.json()));
    const duplicateTab = first?.already_logged ? page : peer;
    await expect(
      duplicateTab.getByText(
        "This draft was already logged. This attempt didn’t change your workout history.",
      ),
    ).toBeVisible();
    expect(first?.workout_id).toBeGreaterThan(0);
    expect(second?.workout_id).toBe(first?.workout_id);
    expect(
      [Boolean(first?.already_logged), Boolean(second?.already_logged)].sort(),
    ).toEqual([false, true]);

    const list = await page.request.get("/api/workouts", { headers });
    expect(list.ok()).toBeTruthy();
    const rows: WorkoutWorkoutResponse[] = await list.json();
    const imported = rows.filter((row) => row.workout_focus === focus);
    expect(imported).toHaveLength(1);
    async function readWorkout(id: number | undefined) {
      const response = await page.request.get(`/api/workouts/${id}`, {
        headers,
      });
      expect(response.ok()).toBeTruthy();
      const { recommendations, sets }: WorkoutWorkoutDetailResponse =
        await response.json();
      return {
        recommendations,
        sets: sets.map(
          ({
            exercise_id,
            workout_date,
            workout_notes,
            workout_focus,
            set_type,
            reps,
            weight,
          }) => ({
            exercise_id,
            workout_date: Date.parse(workout_date),
            workout_notes,
            workout_focus,
            set_type,
            reps,
            weight,
          }),
        ),
      };
    }
    expect(await readWorkout(imported[0]?.id)).toEqual({
      recommendations: draft.recommendations,
      sets: [
        {
          exercise_id: exerciseId,
          workout_date: Date.parse(draft.date),
          workout_notes: notes,
          workout_focus: focus,
          set_type: "warmup",
          reps: 5,
          weight: undefined,
        },
        {
          exercise_id: exerciseId,
          workout_date: Date.parse(draft.date),
          workout_notes: notes,
          workout_focus: focus,
          set_type: "working",
          reps: 8,
          weight: 0,
        },
      ],
    });
    await peer.close();
    await page.goto(`/chat?conversationId=${seeded.conversation_id}`);
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Open workout draft" }),
    ).toHaveCount(0);
    const deletion = await page.request.delete(
      `/api/workouts/${imported[0]?.id}`,
      { headers },
    );
    expect(deletion.ok()).toBeTruthy();
    await page.reload();
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Open saved workout" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Open workout draft" }),
    ).toHaveCount(0);
    await page.goto(lunaEditorURL);
    await expect(
      page.getByRole("heading", { name: "Couldn’t open that Luna draft" }),
    ).toBeVisible();
    await page.goto("/workouts/new");
    await page.getByRole("button", { name: "Notes", exact: true }).click();
    await expect(manualNotes).toHaveValue("Keep this manual draft");
  });
});
