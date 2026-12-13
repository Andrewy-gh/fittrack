-- +goose Up
ALTER TABLE workout ADD COLUMN date_intent TEXT, ADD COLUMN calendar_date DATE;
ALTER TABLE workout ADD CONSTRAINT workout_date_intent_valid CHECK (
    (date_intent IS NULL AND calendar_date IS NULL)
    OR (date_intent IS NOT NULL AND date_intent = 'calendar' AND calendar_date IS NOT NULL)
    OR (date_intent IS NOT NULL AND date_intent = 'instant' AND calendar_date IS NULL)
);

-- +goose Down
ALTER TABLE workout DROP CONSTRAINT workout_date_intent_valid;
ALTER TABLE workout DROP COLUMN calendar_date, DROP COLUMN date_intent;
