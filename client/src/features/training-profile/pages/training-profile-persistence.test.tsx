import { transferableAbortController } from "node:util";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { client } from "@/client/client.gen";
import { TrainingProfilePage, emptyProfile } from "./training-profile-page";

const initialConfig = client.getConfig();
afterEach(() => {
  client.setConfig(initialConfig);
  vi.unstubAllGlobals();
});

beforeEach(() => {
  // jsdom supplies a different AbortSignal realm than Node 24's native Request.
  // Keep cancellation real while using the signal implementation that fetch accepts.
  vi.stubGlobal(
    "AbortController",
    class {
      constructor() {
        return transferableAbortController();
      }
    },
  );
});

function renderProfile(queryClient: QueryClient, userId: string) {
  const root = createRootRoute({
    component: () => <TrainingProfilePage userId={userId} />,
  });
  const router = createRouter({
    routeTree: root,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

it("persists multiple goals across reload, supports clearing, and isolates cached accounts", async () => {
  let persisted = JSON.stringify(emptyProfile);
  client.setConfig({
    baseUrl: "http://localhost/api",
    fetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "PUT") persisted = await request.text();
      return new Response(persisted, {
        headers: { "Content-Type": "application/json" },
      });
    },
  });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const show = (userId: string) => renderProfile(queryClient, userId);
  const user = userEvent.setup();
  let view = show("account-a");
  await user.click(await screen.findByRole("checkbox", { name: "Strength" }));
  await user.click(screen.getByRole("checkbox", { name: "Mobility" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled(),
  );
  view.unmount();
  queryClient.clear();
  view = show("account-a");
  expect(
    await screen.findByRole("checkbox", { name: "Strength" }),
  ).toBeChecked();
  expect(screen.getByRole("checkbox", { name: "Mobility" })).toBeChecked();
  await user.click(screen.getByRole("checkbox", { name: "Strength" }));
  await user.click(screen.getByRole("checkbox", { name: "Mobility" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled(),
  );
  view.unmount();
  queryClient.clear();
  view = show("account-a");
  expect(
    await screen.findByRole("checkbox", { name: "Strength" }),
  ).not.toBeChecked();
  expect(screen.getByRole("checkbox", { name: "Mobility" })).not.toBeChecked();
  view.unmount();
  persisted = JSON.stringify({
    ...emptyProfile,
    goals: ["endurance"],
    primary_goal: "endurance",
  });
  show("account-b");
  expect(
    await screen.findByRole("checkbox", { name: "Endurance" }),
  ).toBeChecked();
  expect(screen.getByRole("checkbox", { name: "Strength" })).not.toBeChecked();
});

it.each([
  ["adds another goal", "Mobility", true],
  ["reverts to the previous goals", "Strength", false],
] as const)(
  "keeps changes saveable when the user %s during a save",
  async (_, goal, checked) => {
    const pending = Promise.withResolvers<void>();
    let pauseNextSave = true;
    let persisted = emptyProfile;
    client.setConfig({
      baseUrl: "http://localhost/api",
      fetch: async (input, init) => {
        const request = new Request(input, init);
        if (request.method === "PUT") {
          const submitted = await request.json();
          if (pauseNextSave) {
            pauseNextSave = false;
            await pending.promise;
          }
          persisted = submitted;
        }
        return Response.json(persisted);
      },
    });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const user = userEvent.setup();
    renderProfile(queryClient, "account-a");

    await user.click(await screen.findByRole("checkbox", { name: "Strength" }));
    const duration = screen.getByRole("spinbutton", {
      name: "Preferred session duration",
    });
    // The API saves a number, so the response drops the leading zero.
    fireEvent.change(duration, { target: { value: "045" } });
    expect(duration).toHaveDisplayValue("045");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(
      await screen.findByRole("button", { name: "Saving..." }),
    ).toBeDisabled();
    const editedGoal = screen.getByRole("checkbox", { name: goal });
    await user.click(editedGoal);
    if (!checked) {
      // The draft now matches the pre-save form while the PUT is pending.
      await user.clear(duration);
    }
    const equipment = screen.getByLabelText("Available equipment");
    await user.type(equipment, "Dumbbells");

    pending.resolve();
    expect(await screen.findByRole("button", { name: "Save" })).toBeEnabled();
    expect(editedGoal).toHaveProperty("checked", checked);
    expect(duration).toHaveDisplayValue(checked ? "45" : "");
    expect(equipment).toHaveValue("Dumbbells");

    await user.keyboard("{Enter}");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Save" })).toBeDisabled(),
    );
    expect(editedGoal).toHaveProperty("checked", checked);
    expect(
      screen.getByRole("button", { name: "Remove Dumbbells" }),
    ).toBeVisible();
  },
);
