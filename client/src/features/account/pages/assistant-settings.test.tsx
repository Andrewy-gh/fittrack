import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { AssistantSettings } from "./assistant-settings";
import { AccountGoalsCard } from "@/features/exercises/components/exercise-goals-card";
import {
  beginExerciseGoalEdit,
  saveExerciseGoalEdit,
} from "@/features/exercises/utils/exercise-goals";

const api = vi.hoisted(() => ({
  getAssistants: vi.fn(),
  postAssistantsApprove: vi.fn(),
  putAssistantsByIdPermissions: vi.fn(),
  deleteAssistantsById: vi.fn(),
  getExerciseTargets: vi.fn(),
  putExerciseTargetsById: vi.fn(),
}));
vi.mock("@/client/sdk.gen", () => api);
vi.mock("@/lib/api/client-config", () => ({}));
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.resetAllMocks();
});
function mount(ui: React.ReactNode) {
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 5 * 60 * 1000 } },
  });
  return render(<QueryClientProvider client={cache}>{ui}</QueryClientProvider>);
}
const callback = "https://alpha.test/cb";
const request = new URLSearchParams({
  client_id: "alpha",
  redirect_uri: callback,
  scope: "profile:read workouts:read",
}).toString();
it("shows the registered callback and shares only selected scopes on approval", async () => {
  const user = userEvent.setup();
  api.getAssistants.mockResolvedValue({
    data: { clients: { alpha: callback } },
  });
  api.postAssistantsApprove.mockRejectedValue(new Error("expired"));
  mount(
    <AssistantSettings
      userId="a"
      accountLabel="owner@example.test"
      request={request}
    />,
  );
  expect(await screen.findByText(/alpha.test/)).toBeVisible();
  expect(screen.getByText(/owner@example.test/)).toBeVisible();
  expect(
    screen.queryByRole("checkbox", { name: /Create workout drafts/ }),
  ).toBeNull();
  expect(screen.getByText(/saved from FitTrack chat/)).toBeVisible();
  expect(screen.getByText(/entire workout history/i)).toBeVisible();
  expect(screen.getByRole("button", { name: "Allow access" })).toBeDisabled();
  expect(
    screen.getByRole("checkbox", { name: /Training profile/ }),
  ).not.toBeChecked();
  await user.click(screen.getByRole("checkbox", { name: /Workout history/ }));
  await user.click(screen.getByRole("button", { name: "Allow access" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Restart");
  expect(JSON.stringify(api.postAssistantsApprove.mock.calls)).not.toContain(
    "owner@example.test",
  );
  expect(api.postAssistantsApprove).toHaveBeenCalledWith(
    expect.objectContaining({
      body: expect.objectContaining({
        history: true,
        profile: false,
        deny: false,
        request,
      }),
    }),
  );
});
it("requires an explicit choice to create drafts and allows draft-only consent", async () => {
  const user = userEvent.setup();
  api.getAssistants.mockResolvedValue({
    data: { clients: { alpha: callback } },
  });
  api.postAssistantsApprove.mockRejectedValue(new Error("expired"));
  mount(
    <AssistantSettings
      userId="a"
      request={request + "+drafts%3Acreate"}
    />,
  );
  const box = await screen.findByRole("checkbox", {
    name: /Create workout drafts/,
  });
  expect(box).not.toBeChecked();
  expect(screen.getByRole("button", { name: "Allow access" })).toBeDisabled();
  await user.click(box);
  await user.click(screen.getByRole("button", { name: "Allow access" }));
  await screen.findByRole("alert");
  expect(api.postAssistantsApprove).toHaveBeenCalledWith(
    expect.objectContaining({
      body: expect.objectContaining({
        drafts: true,
        history: false,
        profile: false,
      }),
    }),
  );
});
const active = {
  id: "one",
  client: "alpha",
  canManage: true,
  permissionVersion: 1,
  scope: "workouts:read profile:read",
};
const connections = (scope = active.scope, permissionVersion = 1) => ({
  data: {
    clients: { alpha: callback },
    connections: [{ ...active, scope, permissionVersion }],
  },
});

it("edits only the selected connection after explicit consent, then shows how to refresh tools", async () => {
  const user = userEvent.setup();
  const expanded = active.scope + " drafts:create";
  api.getAssistants
    .mockResolvedValueOnce(connections())
    .mockResolvedValue(connections(expanded, 2));
  api.putAssistantsByIdPermissions.mockResolvedValue({});
  mount(<AssistantSettings userId="owner" />);
  await user.click(
    await screen.findByRole("button", { name: "Manage permissions" }),
  );
  const save = screen.getByRole("button", { name: "Save permissions" });
  expect(save).toBeDisabled();
  expect(
    screen.getByRole("checkbox", { name: /Workout history/ }),
  ).toBeChecked();
  expect(
    screen.getByRole("checkbox", { name: /Training profile/ }),
  ).toBeChecked();
  const drafts = screen.getByRole("checkbox", {
    name: /Create workout drafts/,
  });
  expect(drafts).not.toBeChecked();
  await user.click(drafts);
  expect(api.putAssistantsByIdPermissions).not.toHaveBeenCalled();
  await user.click(save);
  expect(await screen.findByRole("status")).toHaveTextContent(/refresh/i);
  expect(api.putAssistantsByIdPermissions).toHaveBeenCalledWith(
    expect.objectContaining({
      headers: { "x-fittrack-expected-user": "owner" },
      path: { id: "one" },
      body: { client: "alpha", expectedVersion: 1, scope: expanded },
    }),
  );
  expect(screen.getByText(/Workouts .*Create workout drafts/)).toBeVisible();
  expect(api.deleteAssistantsById).not.toHaveBeenCalled();
  expect(api.postAssistantsApprove).not.toHaveBeenCalled();
});

it("prevents empty consent, supports cancel, and blocks a stale edit after a failed save", async () => {
  const user = userEvent.setup();
  api.getAssistants
    .mockResolvedValueOnce(connections())
    .mockResolvedValue(connections("profile:read", 2));
  api.putAssistantsByIdPermissions.mockRejectedValue(new Error("conflict"));
  mount(<AssistantSettings userId="owner" />);
  const edit = () =>
    screen.findByRole("button", { name: "Manage permissions" });
  await user.click(await edit());
  for (const input of screen.getAllByRole("checkbox")) {
    if ((input as HTMLInputElement).checked) await user.click(input);
  }
  expect(
    screen.getByRole("button", { name: "Save permissions" }),
  ).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(api.putAssistantsByIdPermissions).not.toHaveBeenCalled();
  await user.click(await edit());
  await user.click(screen.getByRole("checkbox", { name: /Training profile/ }));
  await user.click(screen.getByRole("button", { name: "Save permissions" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(/review/i);
  expect(api.putAssistantsByIdPermissions).toHaveBeenCalledWith(
    expect.objectContaining({
      body: {
        client: "alpha",
        expectedVersion: 1,
        scope: "workouts:read",
      },
    }),
  );
  expect(screen.queryByRole("button", { name: "Save permissions" })).toBeNull();
  await user.click(await edit());
  expect(
    screen.getByRole("checkbox", { name: /Workout history/ }),
  ).not.toBeChecked();
});

it.each(["profile:read", active.scope])(
  "blocks an older editor even when the scope returns to %s",
  async (scope) => {
    const user = userEvent.setup();
    api.getAssistants
      .mockResolvedValueOnce(connections())
      .mockResolvedValue(connections(scope, 3));
    mount(<AssistantSettings userId="owner" />);
    await user.click(
      await screen.findByRole("button", { name: "Manage permissions" }),
    );
    await user.click(
      screen.getByRole("checkbox", { name: /Create workout drafts/ }),
    );
    try {
      act(() => focusManager.setFocused(false));
      act(() => focusManager.setFocused(true));
      expect(await screen.findByRole("alert")).toHaveTextContent(
        /changed elsewhere/,
      );
      expect(
        screen.getByRole("button", { name: "Save permissions" }),
      ).toBeDisabled();
      expect(api.putAssistantsByIdPermissions).not.toHaveBeenCalled();
      await user.click(screen.getByRole("button", { name: "Cancel" }));
      await user.click(
        screen.getByRole("button", { name: "Manage permissions" }),
      );
      expect(
        screen.getByRole("checkbox", { name: /Workout history/ }),
      ).toHaveProperty("checked", scope.includes("workouts:read"));
      expect(
        screen.getByRole("checkbox", { name: /Create workout drafts/ }),
      ).not.toBeChecked();
    } finally {
      focusManager.setFocused(undefined);
    }
  },
);

it("shows and revokes a pending approval when the owner returns from another tab", async () => {
  const user = userEvent.setup();
  const empty = { data: { clients: { alpha: callback }, connections: [] } };
  api.getAssistants.mockResolvedValue(empty);
  api.deleteAssistantsById.mockResolvedValue({});
  mount(<AssistantSettings userId="a" />);
  expect(await screen.findByText("No assistants connected.")).toBeVisible();
  try {
    act(() => focusManager.setFocused(false));
    api.getAssistants.mockResolvedValueOnce({
      data: {
        ...empty.data,
        connections: [
          {
            id: "new-grant",
            client: "alpha",
            scope: "profile:read",
            pending: true,
          },
        ],
      },
    });
    act(() => focusManager.setFocused(true));
    expect(await screen.findByText(/Waiting for the assistant/)).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Manage permissions" }),
    ).toBeNull();
    await user.click(screen.getByRole("button", { name: "Disconnect alpha" }));
    expect(api.deleteAssistantsById).toHaveBeenCalledWith(
      expect.objectContaining({ path: { id: "new-grant" } }),
    );
    expect(await screen.findByText("No assistants connected.")).toBeVisible();
  } finally {
    focusManager.setFocused(undefined);
  }
});

it("keeps disconnect available when a later refresh fails", async () => {
  const user = userEvent.setup();
  api.getAssistants
    .mockResolvedValueOnce({
      data: {
        clients: { alpha: callback },
        connections: [{ id: "grant", client: "alpha" }],
      },
    })
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue({
      data: { clients: { alpha: callback }, connections: [] },
    });
  api.deleteAssistantsById.mockResolvedValue({});
  mount(
    <AssistantSettings
      userId="a"
      accountLabel="owner@example.test"
    />,
  );
  await screen.findByRole("button", { name: "Disconnect alpha" });
  expect(screen.getByText(/owner@example.test/)).toBeVisible();
  try {
    act(() => focusManager.setFocused(false));
    act(() => focusManager.setFocused(true));
    expect(await screen.findByRole("alert")).toHaveTextContent(/out of date/);
    await user.click(screen.getByRole("button", { name: "Disconnect alpha" }));
    expect(await screen.findByText("No assistants connected.")).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
  } finally {
    act(() => focusManager.setFocused(undefined));
  }
});

it("withholds approval on a failed refresh even with cached callback data", async () => {
  api.getAssistants
    .mockResolvedValueOnce({
      data: { clients: { alpha: callback }, connections: [] },
    })
    .mockRejectedValue(new Error("offline"));
  mount(
    <AssistantSettings
      userId="a"
      request={request}
    />,
  );
  await screen.findByRole("button", { name: "Allow access" });
  try {
    act(() => focusManager.setFocused(false));
    act(() => focusManager.setFocused(true));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't check access",
    );
    expect(screen.queryByRole("button", { name: "Allow access" })).toBeNull();
    expect(screen.queryByText("No assistants connected.")).toBeNull();
  } finally {
    act(() => focusManager.setFocused(undefined));
  }
});

it.each([true, false])(
  "rejects a different callback and lets the owner revoke a grant (pending=%s)",
  async (pending) => {
    const user = userEvent.setup();
    api.getAssistants
      .mockResolvedValueOnce({
        data: {
          clients: { alpha: callback },
          connections: [
            { id: "grant", client: "alpha", scope: "workouts:read", pending },
          ],
        },
      })
      .mockResolvedValue({
        data: { clients: { alpha: callback }, connections: [] },
      });
    api.deleteAssistantsById.mockResolvedValue({});
    mount(
      <AssistantSettings
        userId="a"
        request={request.replace("alpha.test", "other.test")}
      />,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("invalid");
    expect(screen.queryByRole("button", { name: "Allow access" })).toBeNull();
    expect(
      screen.getByText(
        pending
          ? /Waiting for the assistant/
          : /Last authenticated request: never/,
      ),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Disconnect alpha" }));
    expect(await screen.findByText("No assistants connected.")).toBeVisible();
  },
);
it("keeps a device target local until reviewed and surfaces a conflicting account edit", async () => {
  const user = userEvent.setup();
  const scope = { kind: "account", id: "a" } as const;
  const local = beginExerciseGoalEdit(scope, { exerciseId: 1 }, "lb");
  if (!local) throw new Error("No editor");
  saveExerciseGoalEdit(scope, { exerciseId: 1 }, local, {
    weight: "185",
    reps: "5",
    frequency: "2",
  });
  api.getExerciseTargets.mockResolvedValueOnce({ data: [] }).mockResolvedValue({
    data: [{ exerciseId: 1, weight: 190, reps: 5, unit: "lb", version: 1 }],
  });
  api.putExerciseTargetsById.mockRejectedValue(new Error("stale"));
  mount(
    <AccountGoalsCard
      userId="a"
      scope={scope}
      exerciseId={1}
      exerciseName="Bench"
    />,
  );
  await user.click(await screen.findByRole("button", { name: "Edit" }));
  expect(screen.getByLabelText("Target Weight (lb)")).toHaveValue("185");
  expect(api.putExerciseTargetsById).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Save to account" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't save");
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.getByText(/190 lb/)).toBeVisible());
  expect(api.putExerciseTargetsById).toHaveBeenCalledTimes(1);
});
