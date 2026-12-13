-- +goose Up
ALTER TABLE workout ADD COLUMN duration_seconds INTEGER CHECK (duration_seconds BETWEEN 1 AND 604800);
ALTER TABLE "set" ADD COLUMN timing JSONB CHECK (jsonb_typeof(timing) = 'object');

-- +goose Down
ALTER TABLE "set" DROP COLUMN timing;
ALTER TABLE workout DROP COLUMN duration_seconds;
