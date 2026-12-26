-- +goose Up
-- The one answer to "which day was this workout?": the chosen calendar date, or
-- the timestamp's date in the viewer's zone. Without a zone, use the session's.
-- chat_workout_day stays until no running server calls it.
-- +goose StatementBegin
CREATE FUNCTION public.workout_day(stamp timestamptz, calendar_day date, zone text)
RETURNS date LANGUAGE SQL STABLE AS $$
    -- A leading colon selects tzdata rules, bypassing PostgreSQL abbreviation lookup.
    SELECT CASE WHEN calendar_day IS NOT NULL THEN calendar_day
                WHEN zone IS NULL THEN stamp::date
                ELSE (stamp AT TIME ZONE (':' || zone))::date END
$$;
-- +goose StatementEnd
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fittrack_app') THEN
        GRANT EXECUTE ON FUNCTION public.workout_day(timestamptz, date, text) TO fittrack_app;
    END IF;
END $$;
-- +goose StatementEnd

-- +goose Down
DROP FUNCTION public.workout_day(timestamptz, date, text);
