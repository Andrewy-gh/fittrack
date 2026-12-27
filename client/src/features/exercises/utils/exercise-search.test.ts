import { describe, expect, it } from "vitest";
import type { ExercisecatalogEntry } from "@/client";
import { findSameName, searchExercises } from "./exercise-search";

const entry = (
  id: string,
  name: string,
  equipment: string,
  muscle: string,
): ExercisecatalogEntry => ({
  id,
  name,
  equipment,
  primaryMuscles: [muscle],
  secondaryMuscles: [],
});
const catalog = [
  entry("JM_Press", "JM Press", "barbell", "triceps"),
  entry("Leg_Press", "Leg Press", "machine", "quadriceps"),
  entry(
    "Standing_Military_Press",
    "Standing Military Press",
    "barbell",
    "shoulders",
  ),
];
const exercises = [
  { id: 1, name: "JM press", catalog_id: null },
  { id: 2, name: "Overhead press", catalog_id: "Standing_Military_Press" },
  { id: 3, name: "Zercher squat" },
];
function search(query: string) {
  const results = searchExercises(exercises, catalog, query);
  return {
    own: results.own.map(({ exercise }) => exercise.name),
    catalog: results.catalog.map(({ entry }) => entry.name),
  };
}

describe("searchExercises", () => {
  it("lists a linked entry once, as the user's exercise", () => {
    expect(search("")).toEqual({
      own: ["JM press", "Overhead press", "Zercher squat"],
      catalog: ["JM Press", "Leg Press"],
    });
  });

  it("finds a renamed exercise by its entry's name and equipment", () => {
    expect(search(" military ")).toEqual({
      own: ["Overhead press"],
      catalog: [],
    });
    expect(search("BARBELL")).toEqual({
      own: ["Overhead press"],
      catalog: ["JM Press"],
    });
  });

  it("does not claim a linked exercise works its entry's muscles", () => {
    expect(search("shoulders")).toEqual({ own: [], catalog: [] });
    expect(search("quadriceps").catalog).toEqual(["Leg Press"]);
  });

  it("marks only the entry whose name the user already has", () => {
    const { catalog: matches } = searchExercises(exercises, catalog, "press");
    expect(matches.map(({ sameName }) => sameName?.id)).toEqual([1, undefined]);
  });
});

it("reuses the same variant of a name as the server", () => {
  const variants = [
    { id: 9, name: "dip" },
    { id: 4, name: "Dip " },
  ];
  expect(findSameName(variants, "dip")?.id).toBe(9);
  expect(findSameName(variants, "DIP")?.id).toBe(4);
  expect(findSameName(variants, "Dips")).toBeUndefined();
});
