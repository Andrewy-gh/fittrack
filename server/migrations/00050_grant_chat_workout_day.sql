-- +goose Up
-- Migration 00042 created this function without a grant, so databases with
-- deny-by-default function privileges rejected chat workout queries.
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fittrack_app') THEN
        GRANT EXECUTE ON FUNCTION public.chat_workout_day(timestamptz, text, date, text) TO fittrack_app;
    END IF;
END $$;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fittrack_app') THEN
        REVOKE EXECUTE ON FUNCTION public.chat_workout_day(timestamptz, text, date, text) FROM fittrack_app;
    END IF;
END $$;
-- +goose StatementEnd
