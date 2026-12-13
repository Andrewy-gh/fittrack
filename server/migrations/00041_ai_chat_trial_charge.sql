-- +goose Up
-- Existing runs have no provable charge receipt.
ALTER TABLE ai_chat_run ADD COLUMN trial_charge_subscription_id VARCHAR(256) REFERENCES stripe_subscriptions(stripe_subscription_id) ON DELETE SET NULL;

-- +goose Down
ALTER TABLE ai_chat_run DROP COLUMN trial_charge_subscription_id;
