-- name: GetWorkout :one
SELECT id FROM workout WHERE id = $1 AND user_id = $2;

-- name: ListWorkouts :many
SELECT assistant_draft_id, id, date, notes, workout_focus, created_at, updated_at, date_intent, calendar_date, duration_seconds FROM workout WHERE user_id = $1 ORDER BY date DESC, id DESC;

-- name: GetLatestWorkoutNote :one
SELECT id AS workout_id, date, notes, date_intent, calendar_date
FROM workout
WHERE user_id = $1
  AND notes IS NOT NULL
  AND BTRIM(notes) <> ''
ORDER BY date DESC, id DESC
LIMIT 1;

-- name: CreateWorkout :one
INSERT INTO workout (date, notes, workout_focus, user_id, date_intent, calendar_date, duration_seconds)
VALUES ($1, $2, $3, $4, $5, $6, $7)
RETURNING id;

-- Complex queries for joining data

-- name: GetWorkoutWithSets :many
SELECT 
    w.id as workout_id,
    w.date as workout_date,
    w.notes as workout_notes,
    w.workout_focus as workout_focus,
    w.date_intent,
    w.calendar_date,
    w.recommendation_context,
    w.duration_seconds,
    w.version,
    s.timing,
    (s.id IS NOT NULL)::boolean as has_set,
    COALESCE(s.id, 0)::integer as set_id,
    s.weight,
    COALESCE(s.reps, 0)::integer as reps,
    COALESCE(s.set_type, '')::text as set_type,
    COALESCE(e.id, 0)::integer as exercise_id,
    COALESCE(e.name, '')::text as exercise_name,
    COALESCE(s.exercise_order, 0)::integer as exercise_order,
    COALESCE(s.set_order, 0)::integer as set_order,
    (COALESCE(s.weight, 0) * s.reps)::NUMERIC as volume
FROM workout w
LEFT JOIN ("set" s JOIN exercise e ON s.exercise_id = e.id AND s.user_id = e.user_id)
  ON w.id = s.workout_id AND w.user_id = s.user_id
WHERE w.id = $1 AND w.user_id = $2
ORDER BY s.exercise_order, s.set_order, s.id;

-- name: UpdateWorkout :one
UPDATE workout
SET
    duration_seconds = COALESCE(sqlc.narg(duration_seconds), duration_seconds),
    date = COALESCE(sqlc.narg(date)::timestamptz, date),
    notes = CASE WHEN sqlc.arg(update_notes)::boolean THEN sqlc.narg(notes)::text ELSE notes END,
    workout_focus = CASE WHEN sqlc.arg(update_workout_focus)::boolean THEN sqlc.narg(workout_focus)::text ELSE workout_focus END,
    version = version + 1,
    edit_hash = sqlc.arg(edit_hash)::bytea,
    updated_at = NOW()
WHERE id = sqlc.arg(id) AND user_id = sqlc.arg(user_id)
  AND (sqlc.narg(expected_version)::integer IS NULL OR version = sqlc.narg(expected_version)::integer)
RETURNING id;

-- name: LockTrainingWrites :exec
-- Serializes one owner's writes to workouts, sets, exercises and stored bests.
-- Take it before any row lock: these writes reach the same exercises in
-- different orders, and a stored best is read and rewritten from other rows.
SELECT pg_advisory_xact_lock(hashtextextended('fittrack.training:' || sqlc.arg(user_id)::text, 0));

-- name: SetWorkoutDateIntent :exec
UPDATE workout
SET date_intent = sqlc.narg(date_intent)::text, calendar_date = sqlc.narg(calendar_date)::date
WHERE id = sqlc.arg(id) AND user_id = sqlc.arg(user_id);

-- name: DeleteSetsByWorkout :exec
DELETE FROM "set" 
WHERE workout_id = $1 AND user_id = $2;

-- name: DeleteWorkout :exec
DELETE FROM workout 
WHERE id = $1 
  AND user_id = $2;

-- name: RenameWorkoutFocus :execrows
-- Count the unmodified statement snapshot. FOR UPDATE here could recheck
-- departures after waiting but miss arrivals, yielding a count that never held.
UPDATE workout
SET workout_focus = sqlc.arg(destination)::text, updated_at = NOW()
WHERE workout.user_id = sqlc.arg(user_id)
  AND workout.workout_focus = sqlc.arg(source)::text
  AND (SELECT count(*) FROM workout AS snapshot
       WHERE snapshot.user_id = sqlc.arg(user_id)
         AND snapshot.workout_focus = sqlc.arg(source)::text) = sqlc.arg(expected_count)::bigint;

-- name: ListWorkoutFocusValues :many
SELECT DISTINCT workout_focus
FROM workout
WHERE user_id = $1
  AND workout_focus IS NOT NULL
ORDER BY workout_focus;

-- name: GetContributionData :many
-- Security: This query is protected by both application-level filtering and RLS policies.
-- The WHERE clause filters by user_id (parameter $1), ensuring only the authenticated user's
-- workouts are retrieved. RLS policies on the workout table provide defense-in-depth.
-- The GROUP BY on date and JSON_AGG of workout metadata ensures no cross-user data leakage.
WITH workout_totals AS (
    SELECT
        w.id,
        w.date,
        CASE WHEN w.date_intent = 'calendar' THEN w.calendar_date
             -- A leading colon selects tzdata rules, bypassing PostgreSQL abbreviation lookup.
             WHEN w.date_intent = 'instant' AND sqlc.narg(timezone)::text IS NOT NULL THEN (w.date AT TIME ZONE (':' || sqlc.narg(timezone)::text))::date
             ELSE w.date::date END AS workout_day,
        CASE WHEN w.date_intent IS NOT NULL
             THEN JSONB_BUILD_OBJECT('kind', w.date_intent, 'date', w.calendar_date) END AS date_intent,
        w.workout_focus,
        COUNT(s.id) FILTER (WHERE s.set_type = 'working')::INTEGER AS working_set_count,
        COALESCE(
            SUM(
                CASE
                    WHEN s.set_type = 'working' THEN COALESCE(s.weight, 0)::NUMERIC * s.reps::NUMERIC
                    ELSE 0
                END
            ),
            0
        )::FLOAT8 AS volume
    FROM workout w
    LEFT JOIN "set" s ON s.workout_id = w.id
    WHERE w.user_id = sqlc.arg(user_id)
    GROUP BY w.id, w.date, w.workout_focus
)
SELECT
    wt.workout_day::DATE as date,
    SUM(wt.working_set_count)::INTEGER as count,
    JSON_AGG(JSONB_BUILD_OBJECT(
        'id', wt.id,
        'time', wt.date,
        'dateIntent', wt.date_intent,
        'focus', wt.workout_focus,
        'volume', wt.volume
    ) ORDER BY wt.date, wt.id) as workouts
FROM workout_totals wt
GROUP BY wt.workout_day
ORDER BY date;

-- name: ListTrainingEvidence :many
-- Returns every owned workout in the requested bounds, including workouts with no valid sets.
-- The owned-exercise check excludes corrupt cross-user joins instead of attributing them.
-- A rollback across midnight can put instants from two dates in the same
-- timestamp range. Use the local date for both membership and day counts.
WITH dated_workouts AS (
    SELECT w.id, w.date,
           COALESCE(w.calendar_date, (w.date AT TIME ZONE (':' || sqlc.arg(timezone)::text))::date)::date AS local_day
    FROM workout AS w
    WHERE w.user_id = sqlc.arg(user_id)
      AND w.date <= sqlc.arg(observed_at)
)
SELECT
    w.id AS workout_id,
    w.date AS workout_date,
    w.local_day AS calendar_date,
    e.id AS exercise_id,
    e.catalog_id,
    COUNT(s.id) FILTER (WHERE s.set_type = 'working')::INTEGER AS working_set_count
FROM dated_workouts AS w
LEFT JOIN "set" AS s
    ON s.workout_id = w.id
    AND s.user_id = sqlc.arg(user_id)
    AND EXISTS (
        SELECT 1
        FROM exercise AS owned_exercise
        WHERE owned_exercise.id = s.exercise_id
          AND owned_exercise.user_id = sqlc.arg(user_id)
    )
LEFT JOIN exercise AS e
    ON e.id = s.exercise_id
    AND e.user_id = sqlc.arg(user_id)
WHERE w.local_day >= sqlc.arg(start_day)::date
  AND w.local_day < sqlc.arg(end_day)::date
GROUP BY w.id, w.date, w.local_day, e.id, e.catalog_id
ORDER BY w.date, w.id, e.id;
