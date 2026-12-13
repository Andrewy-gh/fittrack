import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ApplicationUser } from "@/lib/application-user";

vi.mock("@/components/reload-prompt", () => ({ ReloadPrompt: () => null }));
const session = vi.hoisted(() => ({ current: "Alpha" }));
vi.mock("@/stack", () => ({
  stackClientApp: {
    getUser: async () => {
      const id = session.current;
      return { id, getAuthJson: async () => ({ accessToken: id }) };
    },
  },
}));

import { App } from "@/app";
import { client } from "@/client/client.gen";
import { queryClient } from "@/lib/api/api";
import {
  getWorkoutListQueryOptions,
  getWorkoutByIdQueryOptions,
  getWorkoutContributionQueryOptions,
} from "@/features/workouts/api/workout-query-options";
import { getExerciseListQueryOptions } from "@/features/exercises/api/exercise-query-options";
import { Route as LayoutRoute } from "@/routes/_layout";
import { Outlet } from "@tanstack/react-router";

const layout = LayoutRoute.options.component;
const user = (id: string): ApplicationUser => ({
  id,
  displayName: id,
  primaryEmail: null,
  profileImageUrl: null,
  signOut: async () => {},
});
const date = "2026-10-08T12:00:00Z";

afterEach(() => {
  LayoutRoute.update({ component: layout });
  queryClient.clear();
});

it("does not send old-owner history or analytics reads with a new session", async () => {
  const previous = client.getConfig();
  const requests: string[] = [];
  session.current = "Beta";
  client.setConfig({
    fetch: async (input) => {
      if (input instanceof Request) requests.push(input.url);
      return Response.json([]);
    },
  });
  try {
    await expect(
      queryClient.fetchQuery({
        ...getWorkoutListQueryOptions(user("Alpha")),
        retry: false,
      }),
    ).rejects.toBeDefined();
    await expect(
      queryClient.fetchQuery({
        ...getWorkoutByIdQueryOptions(user("Alpha"), 41),
        retry: false,
      }),
    ).rejects.toBeDefined();
    await expect(
      queryClient.fetchQuery({
        ...getWorkoutContributionQueryOptions(user("Alpha")),
        retry: false,
      }),
    ).rejects.toBeDefined();
    expect(requests).toEqual([]);
  } finally {
    client.setConfig(previous);
  }
});

it("loads the new owner’s exercise choices even with a fresh cached exercise list", async () => {
  const previous = client.getConfig();
  const options = (id: string) => ({
    ...getExerciseListQueryOptions(user(id)),
    staleTime: Infinity,
    retry: false,
  });
  client.setConfig({
    baseUrl: "http://localhost/api",
    fetch: async (request) => {
      if (!(request instanceof Request)) throw new Error("Expected request");
      return Response.json([
        { name: request.headers.get("x-stack-access-token") + " exercise" },
      ]);
    },
  });
  try {
    session.current = "Alpha";
    expect(await queryClient.fetchQuery(options("Alpha"))).toEqual([
      { name: "Alpha exercise" },
    ]);
    session.current = "Beta";
    expect(await queryClient.fetchQuery(options("Beta"))).toEqual([
      { name: "Beta exercise" },
    ]);
    await expect(
      queryClient.fetchQuery({ ...options("Alpha"), staleTime: 0 }),
    ).rejects.toBeDefined();
  } finally {
    client.setConfig(previous);
  }
});

it("does not submit an old owner's pending delete using a new session", async () => {
  LayoutRoute.update({ component: Outlet });
  window.scrollTo = () => undefined;
  window.matchMedia = (media) => ({
    matches: false,
    media,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => false,
  });
  const previous = client.getConfig();
  const writes: string[] = [];
  session.current = "Alpha";
  client.setConfig({
    baseUrl: "http://localhost/api",
    fetch: async (input) => {
      if (!(input instanceof Request)) throw new Error("Expected Request");
      const principal = input.headers.get("x-stack-access-token");
      const path = new URL(input.url).pathname;
      if (input.method === "DELETE") {
        writes.push(`${principal} ${path}`);
        return new Response(null, { status: 204 });
      }
      if (
        input.method === "GET" &&
        (path === "/api/workouts/41" || path === "/api/workouts/42")
      ) {
        if (
          (principal === "Alpha" && path === "/api/workouts/41") ||
          (principal === "Beta" && path === "/api/workouts/42")
        ) {
          return Response.json({
            sets: [],
            recommendations: [],
            summary: {
              id: principal === "Alpha" ? 41 : 42,
              date,
              notes: principal + " notes",
            },
          });
        }
        return Response.json({ message: "Not found" }, { status: 404 });
      }
      throw new Error(`Unexpected request ${input.method} ${path}`);
    },
  });
  try {
    // History was cached before another tab created workout 41 and removed its last set.
    queryClient.setQueryData(
      getWorkoutListQueryOptions(user("Alpha")).queryKey,
      [],
    );
    window.history.pushState({}, "", "/workouts/41");
    const view = render(<App user={user("Alpha")} />);
    expect(
      await screen.findByText("Alpha notes", {}, { timeout: 15000 }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    session.current = "Beta";
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Delete Workout",
      }),
    );
    await waitFor(() => expect(screen.getByText(/session/i)).toBeVisible());
    expect(writes).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.getByRole("alertdialog")).toBeVisible();
    await act(async () => view.rerender(<App user={user("Beta")} />));
    await waitFor(() => expect(screen.queryByText("Alpha notes")).toBeNull());
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(writes).toEqual([]);
    await act(async () => {
      window.history.pushState({}, "", "/workouts/42");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(await screen.findByText("Beta notes")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Delete Workout",
      }),
    );
    await waitFor(() => expect(writes).toEqual(["Beta /api/workouts/42"]));
  } finally {
    client.setConfig(previous);
  }
}, 30000);
