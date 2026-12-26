-- +goose Up
-- workout_day replaced this function in 00053. Reverse this migration before
-- rolling the app back to a release without 00053: its chat queries call this.
DROP FUNCTION public.chat_workout_day(timestamptz, text, date, text);

-- +goose Down
-- +goose StatementBegin
CREATE FUNCTION public.chat_workout_day(stamp timestamptz, intent text, calendar_day date, zone text)
RETURNS date LANGUAGE SQL STABLE AS $$
    SELECT CASE WHEN intent = 'calendar' THEN calendar_day
                WHEN intent = 'instant' THEN (stamp AT TIME ZONE (':' || zone))::date
                ELSE stamp::date END
$$;
-- +goose StatementEnd
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fittrack_app') THEN
        GRANT EXECUTE ON FUNCTION public.chat_workout_day(timestamptz, text, date, text) TO fittrack_app;
    END IF;
END $$;
-- +goose StatementEnd
