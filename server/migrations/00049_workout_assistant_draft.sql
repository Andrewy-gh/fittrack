-- +goose Up
ALTER TABLE workout ADD COLUMN assistant_draft_id text, ADD COLUMN assistant_save_hash bytea;
CREATE UNIQUE INDEX workout_assistant_draft ON workout(user_id, assistant_draft_id) WHERE assistant_draft_id IS NOT NULL;

-- +goose Down
DROP INDEX workout_assistant_draft;
ALTER TABLE workout DROP COLUMN assistant_draft_id, DROP COLUMN assistant_save_hash;
