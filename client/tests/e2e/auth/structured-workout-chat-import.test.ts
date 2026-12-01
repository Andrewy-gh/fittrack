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
    browser,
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

    // The idle tab should stop accepting edits when the other tab writes a revision.
    await expect(
      peer.getByText("This Luna draft changed in another tab.", {
        exact: false,
      }),
    ).toBeVisible();
    await expect(
      peer.getByRole("button", { name: "Save", exact: true }),
    ).toHaveCount(0);
    await expect(
      peer.getByRole("button", { name: "Clear", exact: true }),
    ).toHaveCount(0);
    await peer.reload();
    await expect(
      peer.getByText(/original recommendation context will be saved/i),
    ).toBeVisible();
    const logPath = `/api/ai/conversations/${seeded.conversation_id}/latest-workout-draft/log`;
    // This context starts with the same draft but no longer shares browser
    // storage, like a second device signed in to the same account.
    const otherDevice = await browser.newContext({
      baseURL,
      storageState: await page.context().storageState(),
    });
    // Both editors submit while they still own the same revision. Hold the
    // peer request until the winner has saved and cleared the shared slot.
    let releasePeer: (() => void) | undefined;
    const winnerCleared = new Promise<void>((resolve) => {
      releasePeer = resolve;
    });
    let markPeerArrived: (() => void) | undefined;
    const peerArrived = new Promise<void>((resolve) => {
      markPeerArrived = resolve;
    });
    await peer.route(`**${logPath}`, async (route) => {
      markPeerArrived?.();
      await winnerCleared;
      await route.continue();
    });
    const waitForSave = (tab: typeof page) =>
      tab.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === logPath &&
          response.request().method() === "POST",
      );
    const exerciseControls = (tab: typeof page) => [
      tab.getByRole("button", { name: "Notes", exact: true }),
      tab.getByRole("button", { name: "Clear", exact: true }),
      tab.getByRole("link", { name: "Add Exercise", exact: true }),
    ];
    try {
      const remoteEditor = await otherDevice.newPage();
      await remoteEditor.goto(lunaEditorURL);
      await expect(
        remoteEditor.getByRole("button", { name: "Save", exact: true }),
      ).toBeEnabled();
      await peer.getByRole("button", { name: "Save", exact: true }).click();
      await expect(
        peer.getByText("Saving workout…", { exact: true }),
      ).toBeVisible();
      await peerArrived;
      const [response] = await Promise.all([
        waitForSave(page),
        page.getByRole("button", { name: "Save", exact: true }).click(),
      ]);
      expect(response.ok()).toBeTruthy();
      const first: AichatSaveLatestWorkoutDraftResponse = await response.json();
      expect(first.workout_id).toBeGreaterThan(0);
      expect(first.already_logged).toBeFalsy();
      await expect(page).toHaveURL(/\/workouts$/);
      await expect(page.getByRole("link", { name: "Luna Draft" })).toHaveCount(
        0,
      );
      for (const control of exerciseControls(peer))
        await expect(control).toHaveCount(0);
      await expect(
        peer.getByText("Keep rest short", { exact: true }),
      ).toBeVisible();

      const [duplicate] = await Promise.all([
        waitForSave(peer),
        Promise.resolve().then(() => releasePeer?.()),
      ]);
      expect(duplicate.ok()).toBeTruthy();
      const second: AichatSaveLatestWorkoutDraftResponse =
        await duplicate.json();
      expect(second.workout_id).toBe(first.workout_id);
      expect(second.already_logged).toBe(true);
      await expect(
        peer.getByText("This draft was already logged.", { exact: false }),
      ).toBeVisible();
      for (const control of exerciseControls(peer))
        await expect(control).toHaveCount(0);
      await peer.reload();
      await expect(
        peer.getByRole("heading", { name: "Couldn’t open that Luna draft" }),
      ).toBeVisible();
      await remoteEditor.goto("/workouts");
      const resume = remoteEditor.getByRole("link", {
        name: "Luna Draft",
        exact: true,
      });
      await resume.click();
      const editingPeer = await otherDevice.newPage();
      await editingPeer.goto(lunaEditorURL);
      const pendingRequest = remoteEditor.waitForRequest(
        (request) =>
          new URL(request.url()).pathname === logPath &&
          request.method() === "POST",
      );
      let releaseRemote: (() => void) | undefined;
      const remoteHeld = new Promise<void>((resolve) => {
        releaseRemote = resolve;
      });
      await remoteEditor.route(`**${logPath}`, async (route) => {
        await remoteHeld;
        await route.continue();
      });
      try {
        await Promise.all([
          pendingRequest,
          remoteEditor
            .getByRole("button", { name: "Save", exact: true })
            .click(),
        ]);
        // Remount within the same document while the original request is held.
        await remoteEditor.goBack();
        await expect(resume).toBeVisible();
        await remoteEditor.goForward();
        await expect(
          remoteEditor.getByText("Saving workout…", { exact: true }),
        ).toBeVisible();
        for (const control of exerciseControls(remoteEditor))
          await expect(control).toHaveCount(0);

        // A tab on this device writes a newer revision before the server answers.
        await editingPeer
          .getByRole("button", { name: "Notes", exact: true })
          .click();
        const peerNotes = editingPeer
          .getByRole("dialog", { name: "Notes" })
          .getByRole("textbox", { name: "Notes" });
        await peerNotes.fill("Keep these newer notes to copy");
        await peerNotes.press("Escape");
        await editingPeer.reload();
        await expect(
          editingPeer.getByText("Keep these newer notes to copy", {
            exact: true,
          }),
        ).toBeVisible();

        const [duplicate] = await Promise.all([
          waitForSave(remoteEditor),
          Promise.resolve().then(() => releaseRemote?.()),
        ]);
        const result: AichatSaveLatestWorkoutDraftResponse =
          await duplicate.json();
        expect(result.already_logged).toBe(true);
        await expect(
          remoteEditor.getByText("This draft was already logged.", {
            exact: false,
          }),
        ).toBeVisible();
        await remoteEditor
          .getByRole("link", { name: "Back to Workouts" })
          .click();
        await expect(
          remoteEditor.getByRole("link", { name: "In Progress", exact: true }),
        ).toBeVisible();
        await resume.click();
        await expect(
          remoteEditor.getByText("This draft was already logged.", {
            exact: false,
          }),
        ).toBeVisible();
        await expect(
          remoteEditor.getByText("Keep these newer notes to copy", {
            exact: true,
          }),
        ).toBeVisible();
        await expect(
          remoteEditor.getByRole("button", { name: "Save", exact: true }),
        ).toHaveCount(0);
      } finally {
        releaseRemote?.();
      }
    } finally {
      releasePeer?.();
      await otherDevice.close();
    }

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
