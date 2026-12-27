-- +goose Up
-- The user's own primary and secondary muscles for an exercise. NULL means none
-- were chosen, so a catalog match supplies them. No backfill from names or matches.
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '15s';
ALTER TABLE public.exercise
    ADD COLUMN primary_muscles TEXT[],
    ADD COLUMN secondary_muscles TEXT[],
    ADD CONSTRAINT exercise_muscles_check CHECK (
        (primary_muscles IS NULL AND secondary_muscles IS NULL)
        OR (
            primary_muscles IS NOT NULL
            AND secondary_muscles IS NOT NULL
            AND cardinality(primary_muscles) > 0
            AND NOT primary_muscles && secondary_muscles
            AND primary_muscles || secondary_muscles <@ ARRAY[
                'chest', 'shoulders', 'traps', 'lats', 'middle back', 'lower back',
                'biceps', 'triceps', 'forearms', 'abdominals', 'glutes', 'quadriceps',
                'hamstrings', 'calves', 'adductors', 'abductors'
            ]
        )
    );

-- +goose Down
-- Deletes every muscle choice users have saved.
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '15s';
ALTER TABLE public.exercise
    DROP CONSTRAINT exercise_muscles_check,
    DROP COLUMN primary_muscles,
    DROP COLUMN secondary_muscles;
