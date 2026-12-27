import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, expect, it } from "vitest";
import { client } from "@/client/client.gen";
import { queryClient } from "@/lib/api/api";
import { getExerciseListQueryOptions } from "../api/exercise-query-options";
import { CatalogLinkOffer } from "./catalog-link-offer";

const entry = {
  id: "JM_Press",
  name: "JM Press",
  equipment: "barbell",
  primaryMuscles: ["triceps"],
  secondaryMuscles: [],
};
const user = {
  id: "owner",
  displayName: null,
  primaryEmail: null,
  profileImageUrl: null,
  signOut: async () => {},
};
const originalConfig = client.getConfig();
let writes: { url: string; body: unknown }[] = [];
let failure: "write" | "refresh" | undefined;
let savedLink: string | null = null;
let isListLoaded = false;

beforeEach(() => {
  writes = [];
  failure = undefined;
  savedLink = null;
  isListLoaded = false;
  client.setConfig({
    baseUrl: "http://localhost/api",
    fetch: async (input: RequestInfo | URL) => {
      if (!(input instanceof Request)) throw new Error("Expected a request");
      if (input.method === "PUT") {
        writes.push({
          url: new URL(input.url).pathname,
          body: await input.json(),
        });
        if (failure === "write")
          return Response.json({ message: "Unavailable" }, { status: 503 });
        savedLink = entry.id;
        return new Response(null, { status: 204 });
      }
      if (isListLoaded && failure === "refresh")
        return Response.json({ message: "Unavailable" }, { status: 503 });
      isListLoaded = true;
      return Response.json([
        { id: 7, name: "JM press", catalog_id: savedLink },
      ]);
    },
  });
});
afterEach(() => {
  queryClient.clear();
  client.setConfig(originalConfig);
});

function Workout() {
  const [isOffered, setIsOffered] = useState(true);
  const { data } = useQuery(getExerciseListQueryOptions(user));
  const exercise = data?.[0];
  return (
    <main id="main-content">
      <h1 tabIndex={-1}>{exercise?.name}</h1>
      {exercise && isOffered && (
        <CatalogLinkOffer
          exercise={exercise}
          entry={entry}
          isLinked={exercise.catalog_id === entry.id}
          onDismiss={() => setIsOffered(false)}
        />
      )}
      <button>Add set</button>
    </main>
  );
}
async function mount() {
  render(
    <QueryClientProvider client={queryClient}>
      <Workout />
    </QueryClientProvider>,
  );
  await screen.findByRole("button", { name: "Link" });
  return userEvent.setup();
}

it("saves nothing until Link is pressed, then confirms in place", async () => {
  const pointer = await mount();
  expect(screen.getByRole("status")).toHaveTextContent(
    "Using your JM press. Link it to JM Press in the catalog?",
  );
  expect(writes).toEqual([]);

  await pointer.click(screen.getByRole("button", { name: "Link" }));
  await waitFor(() =>
    expect(screen.getByRole("status")).toHaveTextContent("Linked to JM Press."),
  );
  expect(screen.getByRole("status")).toHaveFocus();
  expect(screen.queryByRole("button", { name: "Link" })).toBeNull();
  expect(writes).toEqual([
    { url: "/api/exercises/7/catalog", body: { catalog_id: "JM_Press" } },
  ]);
  expect(screen.getByRole("heading", { name: "JM press" })).toBeVisible();
});

it("goes away without saving when it is declined", async () => {
  const pointer = await mount();
  await pointer.click(screen.getByRole("button", { name: "Not now" }));
  expect(
    screen.queryByRole("region", { name: "Link to the catalog" }),
  ).toBeNull();
  expect(screen.getByRole("heading", { name: "JM press" })).toHaveFocus();
  expect(writes).toEqual([]);
});

it("explains a failed save and can try again", async () => {
  failure = "write";
  const pointer = await mount();
  await pointer.click(screen.getByRole("button", { name: "Link" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Could not link it. Please try again.",
  );
  expect(screen.getByRole("button", { name: "Add set" })).toBeEnabled();

  failure = undefined;
  await pointer.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() =>
    expect(screen.getByRole("status")).toHaveTextContent("Linked to JM Press."),
  );
  expect(screen.queryByRole("alert")).toBeNull();
  expect(writes).toHaveLength(2);
});

it("shows the saved link in the exercise list even if the refresh fails", async () => {
  failure = "refresh";
  const pointer = await mount();
  await pointer.click(screen.getByRole("button", { name: "Link" }));
  await waitFor(() =>
    expect(screen.getByRole("status")).toHaveTextContent("Linked to JM Press."),
  );
});
