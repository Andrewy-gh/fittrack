import type { ExercisecatalogEntry, ExerciseExerciseResponse } from "@/client";

/** A saved exercise, as far as the exercise lists and pickers need it. */
export type OwnExercise = Pick<ExerciseExerciseResponse, "id" | "name"> & {
  /** The linked catalog entry. Whether the user typed the name is not known. */
  readonly catalog_id?: string | null;
};

/** One of the user's exercises that matches a search. */
export type OwnMatch<Exercise extends OwnExercise> = {
  readonly exercise: Exercise;
  /** The linked entry, once the catalog has loaded. */
  readonly entry?: ExercisecatalogEntry;
};

/** A catalog entry that matches a search and is not linked to any exercise. */
export type CatalogMatch<Exercise extends OwnExercise> = {
  readonly entry: ExercisecatalogEntry;
  /** The user's exercise that saving this entry's name would reuse. */
  readonly sameName?: Exercise;
};

/** Both groups of a combined search. */
export type ExerciseSearchResults<Exercise extends OwnExercise> = {
  readonly own: readonly OwnMatch<Exercise>[];
  readonly catalog: readonly CatalogMatch<Exercise>[];
};

function normalize(name: string) {
  return name.trim().toLowerCase();
}

/**
 * Find the exercise the server would reuse for a name.
 *
 * @param exercises - The user's exercises.
 * @param name - The name to look up. Case and outer spaces are ignored.
 * @returns The exact match, else the oldest variant, else `undefined`.
 */
export function findSameName<Exercise extends OwnExercise>(
  exercises: readonly Exercise[],
  name: string,
): Exercise | undefined {
  const wanted = normalize(name);
  const variants = exercises
    .filter((exercise) => normalize(exercise.name) === wanted)
    .sort((a, b) => a.id - b.id);
  return variants.find((exercise) => exercise.name === name) ?? variants[0];
}

/**
 * Search the user's exercises and the rest of the catalog together.
 *
 * @param exercises - The user's exercises.
 * @param catalog - The loaded catalog, or an empty list without one.
 * @param query - The search text. Blank matches everything.
 * @returns Both groups. A linked entry appears only as the user's exercise.
 */
export function searchExercises<Exercise extends OwnExercise>(
  exercises: readonly Exercise[],
  catalog: readonly ExercisecatalogEntry[],
  query: string,
): ExerciseSearchResults<Exercise> {
  const wanted = normalize(query);
  const entries = new Map(catalog.map((entry) => [entry.id, entry]));
  const linked = new Set(exercises.map((exercise) => exercise.catalog_id));

  return {
    // A renamed exercise is also found by its entry's name and equipment. Its
    // muscles are left out, because the user may have chosen different ones.
    own: exercises
      .map((exercise) => ({
        exercise,
        entry: entries.get(exercise.catalog_id ?? ""),
      }))
      .filter(({ exercise, entry }) =>
        [exercise.name, entry?.name, entry?.equipment].some((text) =>
          text?.toLowerCase().includes(wanted),
        ),
      ),
    catalog: catalog
      .filter(
        (entry) => !linked.has(entry.id) && matchesCatalogEntry(entry, query),
      )
      .map((entry) => ({
        entry,
        sameName: findSameName(exercises, entry.name),
      })),
  };
}

/**
 * Check a catalog entry's name, equipment and muscles against a search.
 *
 * @param entry - The catalog entry.
 * @param query - The search text. Blank matches everything.
 * @returns Whether any of the entry's text contains the search.
 */
export function matchesCatalogEntry(
  entry: ExercisecatalogEntry,
  query: string,
): boolean {
  return [
    entry.name,
    entry.equipment,
    ...entry.primaryMuscles,
    ...entry.secondaryMuscles,
  ]
    .join(" ")
    .toLowerCase()
    .includes(normalize(query));
}
