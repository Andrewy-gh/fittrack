# Exercise catalog

[`catalog.json`](../server/internal/exercisecatalog/catalog.json) is the source of
truth. Its records are copied unchanged from
[yuhonas/free-exercise-db](https://github.com/yuhonas/free-exercise-db/tree/a859101d633a01c4a1a920d6a8ce41dabba0705f)
at the pinned commit, under the retained
[Unlicense](../server/internal/exercisecatalog/LICENSE.md).

## Rules

- Never rename an ID or reuse it for a different movement. Saved exercises refer to it.
- Never link an exercise because its name matches an entry. The app may offer the link;
  only the user makes it. `POST /exercises` accepts a `catalog_id` for a new exercise
  and ignores it when the user already has one with that name.
- Muscle labels are the source's descriptions, not measured training effect. The
  reviewed roles in [`muscle_contributions.go`](../server/internal/workout/muscle_contributions.go)
  are separate and deliberately incomplete. Do not fill them in from catalog labels.

## Muscles on an exercise

An exercise stores only its catalog ID, so a corrected entry reaches every matched
exercise when the server deploys. No data sync runs.

Users can choose their own primary and secondary muscles on the exercise page. That
choice is saved on the exercise and replaces the entry's muscles until they reset it,
so later corrections to the entry do not reach it. The Muscle sets analytics ignore it.

The allowed labels are `Muscles` in [`catalog.go`](../server/internal/exercisecatalog/catalog.go).
A new label also needs the `exercise_muscles_check` constraint, the `enums` tags in
[`muscles.go`](../server/internal/exercise/muscles.go) and the client picker.

## Changing the list

1. Edit `catalog.json`.
2. From the repository root, run `node scripts/catalog-sql.mjs --write` to update `server/schema.sql`.
3. Save the output of `node scripts/catalog-sql.mjs --snippet` in a **new** migration. Add
   bounded timeouts and a Down step that refuses to remove IDs still in use, as in
   [`00043`](../server/migrations/00043_expand_exercise_catalog.sql).
4. Run the [server integration tests](../server/README.md#tests). `TestCatalogStorageMembership`
   compares the catalog with both database schemas.

Apply the migration before deploying the API. Do not use a new ID until every running API
instance has the new catalog; older ones return errors for IDs they do not know.
