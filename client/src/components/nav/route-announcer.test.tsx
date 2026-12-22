import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { lazy, Suspense } from "react";
import { expect, it, vi } from "vitest";
import { RouteAnnouncer } from "./route-announcer";

it("names each page and focuses a lazy page heading only when focus was lost", async () => {
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  const user = userEvent.setup();
  let finishLoading = () => {};
  const LazyPage = lazy(
    () =>
      new Promise<{ default: () => React.JSX.Element }>((resolve) => {
        finishLoading = () =>
          resolve({
            default: () => (
              <main>
                <h1>New</h1>
              </main>
            ),
          });
      }),
  );
  const root = createRootRoute({
    component: () => (
      <>
        <RouteAnnouncer />
        <Link to="/">Home</Link>
        <Outlet />
      </>
    ),
  });
  const home = createRoute({
    getParentRoute: () => root,
    path: "/",
    component: () => (
      <main>
        <h1>Welcome</h1>
        <Link to="/workouts/new">Create</Link>
      </main>
    ),
  });
  const next = createRoute({
    getParentRoute: () => root,
    path: "/workouts/new",
    staticData: { title: "New Workout" },
    component: () => (
      <Suspense fallback={<p>Loading</p>}>
        <LazyPage />
      </Suspense>
    ),
  });
  render(
    <RouterProvider
      router={createRouter({
        routeTree: root.addChildren([home, next]),
        history: createMemoryHistory({ initialEntries: ["/"] }),
      })}
    />,
  );

  await screen.findByRole("heading", { name: "Welcome" });
  expect(document.title).toBe("FitTrack - track your workouts");
  expect(document.body).toHaveFocus();

  await user.click(screen.getByRole("link", { name: "Create" }));
  await screen.findByText("Loading");
  finishLoading();
  const heading = await screen.findByRole("heading", { name: "New" });
  await waitFor(() => expect(heading).toHaveFocus());
  expect(document.title).toBe("New Workout | FitTrack");

  const persistentLink = screen.getByRole("link", { name: "Home" });
  await user.click(persistentLink);
  await screen.findByRole("heading", { name: "Welcome" });
  expect(persistentLink).toHaveFocus();
  expect(document.title).toBe("FitTrack - track your workouts");
});
