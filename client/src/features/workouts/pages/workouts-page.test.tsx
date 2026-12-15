import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import userEvent from "@testing-library/user-event";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createContext, useContext } from "react";
import { clearCurrentDeviceAccountState } from "@/features/account/utils/current-device-state";
import { afterEach, expect, it, vi } from "vitest";
import { getWorkoutListQueryOptions } from "../api/workout-query-options";
import { WorkoutsPage } from "./workouts-page";
import {
  newWorkoutSearchValidator,
  workoutsSearchValidator,
} from "@/lib/route-search-validation";
import {
  assistantCopyStorage,
  startWorkoutDraft,
  lunaWorkoutDraftStorage,
  workoutDraftStorage,
} from "@/lib/local-storage";

vi.mock("@/hooks/use-display-mode", () => ({ useDisplayMode: () => "pwa" }));
vi.mock("@/stack", () => ({ stackClientApp: null }));

const user = {
  id: "draft-owner",
  displayName: "Draft Owner",
  primaryEmail: null,
  profileImageUrl: null,
  signOut: async () => {},
};
const otherUser = { ...user, id: "other-owner" };
const AccountContext = createContext(user);
const workout = { date: "2026-10-08T12:00:00Z", exercises: [] };
const lunaDraft = { conversationId: 12, sourceRunId: 34, workout };

const proposals = vi.hoisted(() => ({
  getAssistantDrafts: vi.fn(),
  deleteAssistantDraftsById: vi.fn(),
}));
vi.mock("@/client/sdk.gen", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/client/sdk.gen")>()),
  ...proposals,
}));
const proposed = {
  id: "proposal-1",
  client: "Claude",
  createdAt: "2026-12-12T12:34:00Z",
  proposal: {
    focus: "Push session",
    notes: "Pause on each rep",
    exercises: [
      {
        name: "Bench",
        sets: [
          { setType: "warmup", weightLb: 65, reps: 10 },
          { setType: "working", reps: 8 },
        ],
      },
    ],
  },
};
async function mountList(initial = "/workouts", savedId?: string) {
  proposals.getAssistantDrafts.mockResolvedValue({ data: [] });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity } },
  });
  for (const account of [user, otherUser]) {
    queryClient.setQueryData(
      getWorkoutListQueryOptions(account).queryKey,
      savedId
        ? [
            {
              id: 42,
              assistantDraftId: savedId,
              updated_at: workout.date,
              user_id: account.id,
              date: workout.date,
              created_at: workout.date,
              workout_focus: "Saved legs",
            },
          ]
        : [],
    );
  }
  const root = createRootRoute();
  const list = createRoute({
    getParentRoute: () => root,
    path: "/workouts/",
    validateSearch: workoutsSearchValidator,
    component: function List() {
      return (
        <WorkoutsPage
          user={useContext(AccountContext)}
          search={list.useSearch()}
        />
      );
    },
  });
  const editor = createRoute({
    getParentRoute: () => root,
    path: "/workouts/new",
    validateSearch: newWorkoutSearchValidator,
  });
  const detail = createRoute({
    getParentRoute: () => root,
    path: "/workouts/$workoutId",
    component: () => <p>Saved workout</p>,
  });
  const router = createRouter({
    routeTree: root.addChildren([list, editor, detail]),
    history: createMemoryHistory({ initialEntries: [initial] }),
  });
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  const page = (account: typeof user) => (
    <AccountContext.Provider value={account}>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </AccountContext.Provider>
  );
  const { rerender } = render(page(user));
  if (!savedId) await screen.findByRole("heading", { name: "Workouts" });
  return {
    router,
    switchAccount: (account: typeof user) => rerender(page(account)),
  };
}

afterEach(() => {
  cleanup();
  clearCurrentDeviceAccountState(user.id);
  lunaWorkoutDraftStorage.clear(user.id);
  vi.restoreAllMocks();
  proposals.getAssistantDrafts.mockReset();
  proposals.deleteAssistantDraftsById.mockReset();
});

it("parses each stored draft only when its bytes change, including cross-tab changes", async () => {
  workoutDraftStorage.save(workout, user.id);
  lunaWorkoutDraftStorage.save(user.id, lunaDraft);
  const parse = vi.spyOn(JSON, "parse");
  const parseCount = (payload: unknown) => {
    const raw = JSON.stringify(payload);
    return parse.mock.calls.filter(([text]) => text === raw).length;
  };
  const { router } = await mountList();
  expect(
    screen.getByRole("link", { name: /Resume manual workout/ }),
  ).toBeVisible();
  expectLuna("12%3A34");
  for (const page of [2, 3]) {
    await act(async () => {
      await router.navigate({ to: "/workouts", search: { page } });
    });
  }
  expect({ manual: parseCount(workout), luna: parseCount(lunaDraft) }).toEqual({
    manual: 1,
    luna: 1,
  });

  const replacement = { ...lunaDraft, sourceRunId: 35 };
  const key = `luna-workout-form-data-${user.id}`;
  const newValue = JSON.stringify(replacement);
  act(() => {
    localStorage.setItem(key, newValue);
    // jsdom does not have a second tab; deliver the receiving tab's event.
    window.dispatchEvent(
      new StorageEvent("storage", { key, newValue, storageArea: localStorage }),
    );
  });
  expectLuna("12%3A35");
  expect({
    manual: parseCount(workout),
    replacement: parseCount(replacement),
  }).toEqual({ manual: 1, replacement: 1 });
});

it("updates the mounted list for same-tab saves and clears without rewriting identical drafts", async () => {
  await mountList();
  const write = vi.spyOn(Storage.prototype, "setItem");
  act(() => {
    for (let i = 0; i < 3; i++) {
      workoutDraftStorage.save(workout, user.id);
      expect(lunaWorkoutDraftStorage.save(user.id, lunaDraft)).toBe(true);
    }
  });
  const writeCount = (payload: unknown) => {
    const raw = JSON.stringify(payload);
    return write.mock.calls.filter(([, value]) => value === raw).length;
  };
  expect({ manual: writeCount(workout), luna: writeCount(lunaDraft) }).toEqual({
    manual: 1,
    luna: 1,
  });
  expect(
    screen.getByRole("link", { name: /Resume manual workout/ }),
  ).toBeVisible();
  expectLuna("12%3A34");

  act(() => {
    workoutDraftStorage.clear(user.id);
    lunaWorkoutDraftStorage.clear(user.id);
  });
  expectNoResumeLinks();
});

function expectLuna(id: string) {
  fireEvent.click(screen.getByRole("button", { name: "2 open" }));
  expect(
    screen.getByRole("link", { name: /Resume Luna workout draft/ }),
  ).toHaveAttribute("href", expect.stringContaining(id));
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
}

function expectNoResumeLinks() {
  expect(screen.getByRole("link", { name: "New Workout" })).toBeVisible();
  expect(
    screen.queryByRole("link", { name: /Resume manual workout/ }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("link", { name: /Resume Luna workout draft/ }),
  ).not.toBeInTheDocument();
}

function expectResumeLinks() {
  expect(
    screen.getByRole("link", { name: /Resume manual workout/ }),
  ).toBeVisible();
  expectLuna("12%3A34");
}

it.each(["device reset", "another tab"] as const)(
  "removes both resume links on a bulk clear from %s without navigation",
  async (source) => {
    workoutDraftStorage.save(workout, user.id);
    lunaWorkoutDraftStorage.save(user.id, lunaDraft);
    workoutDraftStorage.save(workout, otherUser.id);
    lunaWorkoutDraftStorage.save(otherUser.id, lunaDraft);
    await mountList();
    expectResumeLinks();

    act(() => {
      if (source === "device reset") {
        clearCurrentDeviceAccountState(user.id);
      } else {
        localStorage.clear();
        window.dispatchEvent(
          new StorageEvent("storage", { key: null, storageArea: localStorage }),
        );
      }
    });

    expectNoResumeLinks();
    if (source === "device reset") {
      expect(workoutDraftStorage.load(otherUser.id)).toMatchObject(workout);
      expect(lunaWorkoutDraftStorage.load(otherUser.id)).toMatchObject(
        lunaDraft,
      );
    }
  },
);

it("switches to the active account's draft slots without retaining the previous account's links", async () => {
  workoutDraftStorage.save(workout, user.id);
  lunaWorkoutDraftStorage.save(user.id, lunaDraft);
  lunaWorkoutDraftStorage.save(otherUser.id, {
    ...lunaDraft,
    conversationId: 56,
  });
  const { switchAccount } = await mountList();
  expectResumeLinks();

  switchAccount(otherUser);
  expect(screen.getByRole("link", { name: "New Workout" })).toBeVisible();
  expect(
    screen.getByRole("link", { name: /Resume Luna workout draft/ }),
  ).toHaveAttribute("href", expect.stringContaining("56%3A34"));

  switchAccount(user);
  expectResumeLinks();
});

it("recovers from malformed JSON when a valid draft replaces it", async () => {
  localStorage.setItem(`workout-entry-form-data-${user.id}`, "{");
  localStorage.setItem(`luna-workout-form-data-${user.id}`, "{");
  await mountList();
  expectNoResumeLinks();

  act(() => {
    workoutDraftStorage.save(workout, user.id);
    expect(lunaWorkoutDraftStorage.save(user.id, lunaDraft)).toBe(true);
  });
  expectResumeLinks();
});

it("retries an identical payload after a quota failure", async () => {
  await mountList();
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const quotaFailure = () => {
    throw new DOMException("Storage full", "QuotaExceededError");
  };
  vi.spyOn(Storage.prototype, "setItem")
    .mockImplementationOnce(quotaFailure)
    .mockImplementationOnce(quotaFailure);

  act(() => {
    workoutDraftStorage.save(workout, user.id);
    expect(lunaWorkoutDraftStorage.save(user.id, lunaDraft)).toBe(false);
  });
  expect(warn).toHaveBeenCalledWith(
    "Failed to save to localStorage:",
    expect.objectContaining({ name: "QuotaExceededError" }),
  );
  expectNoResumeLinks();

  act(() => {
    workoutDraftStorage.save(workout, user.id);
    expect(lunaWorkoutDraftStorage.save(user.id, lunaDraft)).toBe(true);
  });
  expectResumeLinks();
});

it("opens a linked proposal for review and starts an editable copy only on request", async () => {
  const person = userEvent.setup();
  lunaWorkoutDraftStorage.save(user.id, lunaDraft);
  proposals.getAssistantDrafts.mockResolvedValueOnce({ data: [proposed] });
  const { router } = await mountList("/workouts?draft=proposal-1");
  expect(await screen.findByText("Push session")).toBeVisible();
  await person.click(screen.getByText("Review sets and notes"));
  expect(screen.getByText(/10 reps × 65 lb/)).toBeVisible();
  expect(workoutDraftStorage.load(user.id)).toBeNull();
  await person.click(screen.getByRole("button", { name: "Start workout" }));
  await waitFor(() =>
    expect(router.state.location.pathname).toBe("/workouts/new"),
  );
  const id = new URLSearchParams(router.state.location.searchStr).get(
    "assistantCopy",
  )!;
  expect(id).toBeTruthy();
  expect(workoutDraftStorage.load(user.id)).toBeNull();
  expect(assistantCopyStorage(user.id, id).load()).toMatchObject({
    dateIntent: { kind: "instant" },
    workoutFocus: "Push session",
    notes: "Pause on each rep",
    exercises: [
      {
        name: "Bench",
        sets: [
          { setType: "warmup", reps: 10, weight: 65 },
          { setType: "working", reps: 8 },
        ],
      },
    ],
  });
  expect(lunaWorkoutDraftStorage.load(user.id)?.conversationId).toBe(12);
  expect(assistantCopyStorage(otherUser.id, id).load()).toBeNull();
  clearCurrentDeviceAccountState(user.id);
  expect(assistantCopyStorage(user.id, id).load()).toBeNull();
  expect(proposals.deleteAssistantDraftsById).not.toHaveBeenCalled();
});

it("protects an in-progress workout and removes only the confirmed account proposal", async () => {
  const person = userEvent.setup();
  workoutDraftStorage.save(workout, user.id);
  proposals.getAssistantDrafts.mockResolvedValueOnce({ data: [proposed] });
  proposals.deleteAssistantDraftsById.mockResolvedValue({});
  await mountList("/workouts?draft=proposal-1");
  expect(await screen.findByText(/Finish or discard/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Start workout" })).toBeNull();
  await person.click(
    screen.getByRole("button", { name: "Suggestion options" }),
  );
  expect(proposals.deleteAssistantDraftsById).not.toHaveBeenCalled();
  await person.click(screen.getByRole("button", { name: "Remove suggestion" }));
  await waitFor(() => expect(screen.queryByText("Push session")).toBeNull());
  expect(proposals.deleteAssistantDraftsById).toHaveBeenCalledWith(
    expect.objectContaining({
      headers: { "x-fittrack-expected-user": user.id },
      path: { id: proposed.id },
    }),
  );
  expect(workoutDraftStorage.load(user.id)?.date).toBe(workout.date);
});
it("does not replace a draft written in another tab between rendering and starting", async () => {
  const person = userEvent.setup();
  proposals.getAssistantDrafts.mockResolvedValueOnce({ data: [proposed] });
  const { router } = await mountList("/workouts?draft=proposal-1");
  const button = await screen.findByRole("button", { name: "Start workout" });
  localStorage.setItem(
    "workout-entry-form-data-" + user.id,
    JSON.stringify(workout),
  );
  await person.click(button);
  expect(await screen.findByRole("alert")).toHaveTextContent("current workout");
  expect(workoutDraftStorage.load(user.id)?.date).toBe(workout.date);
  expect(router.state.location.pathname).toBe("/workouts");
});

it("keeps a manual workout saved by another tab during the proposal write", async () => {
  const person = userEvent.setup();
  proposals.getAssistantDrafts.mockResolvedValueOnce({ data: [proposed] });
  const { router } = await mountList("/workouts?draft=proposal-1");
  const button = await screen.findByRole("button", { name: "Start workout" });
  const write = Storage.prototype.setItem;
  let raced = false;
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
    this: Storage,
    key,
    value,
  ) {
    if (!raced && value.includes("Push session")) {
      raced = true;
      write.call(
        this,
        "workout-entry-form-data-" + user.id,
        JSON.stringify(workout),
      );
    }
    write.call(this, key, value);
  });
  await person.click(button);
  await waitFor(() =>
    expect(router.state.location.pathname).toBe("/workouts/new"),
  );
  expect(raced).toBe(true);
  const id = new URLSearchParams(router.state.location.searchStr).get(
    "assistantCopy",
  )!;
  expect(assistantCopyStorage(user.id, id).load()?.workoutFocus).toBe(
    "Push session",
  );
  await act(async () => {
    await router.navigate({ to: "/workouts" });
  });
  expect(
    await screen.findByRole("link", { name: /Resume assistant workout/ }),
  ).toHaveAttribute("href", `/workouts/new?assistantCopy=${id}`);
  await person.click(screen.getByRole("button", { name: "2 open" }));
  expect(
    screen.getByRole("link", { name: /Resume manual workout/ }),
  ).toHaveAttribute("href", "/workouts/new");
  act(() => assistantCopyStorage(user.id, id).clear());
  expect(workoutDraftStorage.load(user.id)?.date).toBe(workout.date);
});

it("a retired editor cannot overwrite or clear a replacement assistant copy", async () => {
  const first = await startWorkoutDraft(user.id, workout);
  if (typeof first === "string") throw Error(first);
  const old = assistantCopyStorage(user.id, first.id);
  assistantCopyStorage(user.id, first.id).clear();
  const second = await startWorkoutDraft(user.id, {
    ...workout,
    workoutFocus: "Replacement",
  });
  if (typeof second === "string") throw Error(second);
  const current = assistantCopyStorage(user.id, second.id);
  old.save({ ...workout, workoutFocus: "Stale" });
  expect(current.load()?.workoutFocus).toBe("Replacement");
  old.clear();
  expect(current.load()?.workoutFocus).toBe("Replacement");
  expect(old.load()).toBeNull();
});

it("keeps draft ten distinct through start, back, resume and discard", async () => {
  const person = userEvent.setup();
  const data = Array.from({ length: 10 }, (_, i) => ({
    ...proposed,
    id: "proposal-" + (i + 1),
    proposal: { ...proposed.proposal, focus: "Plan " + (i + 1) },
  }));
  proposals.getAssistantDrafts.mockResolvedValueOnce({ data });
  const { router } = await mountList();
  proposals.getAssistantDrafts.mockResolvedValue({ data });
  await person.click(
    await screen.findByRole("button", { name: "View all (10)" }),
  );
  await person.click(screen.getByRole("button", { name: /Plan 10/ }));
  await person.click(screen.getByRole("button", { name: "Start workout" }));
  await waitFor(() =>
    expect(router.state.location.pathname).toBe("/workouts/new"),
  );
  const id = new URLSearchParams(router.state.location.searchStr).get(
    "assistantCopy",
  )!;
  const copy = assistantCopyStorage(user.id, id);
  expect(copy.load()?.assistantDraftId).toBe("proposal-10");
  await act(async () => {
    router.history.back();
  });
  expect(
    await screen.findByRole("link", { name: /Resume assistant workout/ }),
  ).toHaveAttribute("href", "/workouts/new?assistantCopy=" + id);
  expect(screen.queryByRole("button", { name: "Start workout" })).toBeNull();
  await person.click(
    screen.getByRole("button", { name: "Other suggestions (9)" }),
  );
  expect(screen.queryByRole("button", { name: /Plan 10/ })).toBeNull();
  await person.click(screen.getByRole("button", { name: /Plan 2/ }));
  expect(screen.queryByRole("button", { name: "Start workout" })).toBeNull();
  act(() => copy.clear());
  await act(async () => {
    await router.navigate({
      to: "/workouts",
      search: { draft: "proposal-10" },
    });
  });
  expect(await screen.findByText("Plan 10")).toBeVisible();
  expect(screen.getByRole("button", { name: "View all (10)" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Start workout" })).toBeEnabled();
}, 20000);

it("opens the logged workout from its original review link", async () => {
  const { router } = await mountList(
    "/workouts?draft=proposal-1",
    "proposal-1",
  );
  expect(await screen.findByText("Saved workout")).toBeVisible();
  expect(router.state.location.pathname).toBe("/workouts/42");
  expect(screen.queryByRole("button", { name: "Start workout" })).toBeNull();
});
it("keeps unmatched legacy copies and same-title suggestions separate", async () => {
  const old = await startWorkoutDraft(user.id, {
    ...workout,
    workoutFocus: proposed.proposal.focus,
  });
  if (typeof old === "string") throw Error(old);
  proposals.getAssistantDrafts.mockResolvedValueOnce({ data: [proposed] });
  await mountList("/workouts?draft=proposal-1");
  expect(await screen.findByText(/Finish or discard/)).toBeVisible();
  expect(
    screen.getByRole("link", { name: /Resume assistant workout/ }),
  ).toHaveAttribute("href", "/workouts/new?assistantCopy=" + old.id);
  expect(proposals.deleteAssistantDraftsById).not.toHaveBeenCalled();
});
