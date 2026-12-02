-- +goose Up
ALTER TABLE ai_chat_run ADD COLUMN system_prompt TEXT NOT NULL DEFAULT '';

-- +goose Down
ALTER TABLE ai_chat_run DROP COLUMN system_prompt;
