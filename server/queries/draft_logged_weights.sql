-- name: ListDraftLoggedWeights :many
SELECT e.id AS exercise_id, e.name, COALESCE(e.catalog_id, '')::text AS catalog_id,
       latest.day AS workout_date, s.reps, s.set_type, MIN(s.weight)::numeric AS weight
FROM exercise e
CROSS JOIN LATERAL (
    SELECT w.id, resolved.day
    FROM "set" prior
    JOIN workout w ON w.id = prior.workout_id AND w.user_id = prior.user_id
    CROSS JOIN LATERAL (SELECT chat_workout_day(w.date,w.date_intent,w.calendar_date,sqlc.arg(timezone)::text)::date AS day) resolved
    WHERE prior.exercise_id = e.id AND prior.user_id = e.user_id
      AND resolved.day >= sqlc.arg(history_start)::date
      -- Preserve the strict before-draft cutoff for sessions on the same civil day.
      AND (resolved.day, w.date) < (sqlc.arg(end_day)::date, sqlc.arg(end_instant)::timestamptz)
    ORDER BY resolved.day DESC, w.date DESC, w.id DESC
    LIMIT 1
) latest
JOIN "set" s ON s.workout_id = latest.id AND s.exercise_id = e.id AND s.user_id = e.user_id
WHERE e.user_id = sqlc.arg(user_id)
  AND e.catalog_id IS NOT NULL
  AND e.name = ANY(sqlc.arg(exercise_names)::text[])
GROUP BY e.id, e.name, e.catalog_id, latest.day, s.reps, s.set_type
HAVING COUNT(*) = COUNT(s.weight) AND MIN(s.weight) = MAX(s.weight) AND MIN(s.weight) > 0
ORDER BY e.id, s.set_type, s.reps;
