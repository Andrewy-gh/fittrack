-- +goose Up
ALTER TABLE ai_chat_run ADD COLUMN request_timezone text NOT NULL DEFAULT 'UTC';
-- +goose StatementBegin
CREATE FUNCTION chat_workout_day(stamp timestamptz, intent text, calendar_day date, zone text)
RETURNS date LANGUAGE SQL STABLE AS $$
    SELECT CASE WHEN intent = 'calendar' THEN calendar_day
                WHEN intent = 'instant' THEN (stamp AT TIME ZONE (':' || zone))::date
                ELSE (stamp AT TIME ZONE 'UTC')::date END
$$;
-- +goose StatementEnd

-- +goose Down
DROP FUNCTION chat_workout_day(timestamptz,text,date,text);
ALTER TABLE ai_chat_run DROP COLUMN request_timezone;
