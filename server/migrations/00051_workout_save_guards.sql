-- +goose Up
-- save_key identifies one device draft, so repeating a save whose reply was lost
-- returns the first workout. version lets an editor detect a newer saved edit,
-- and edit_hash lets it repeat its own edit when that reply was lost.
ALTER TABLE workout
    ADD COLUMN save_key uuid,
    ADD COLUMN save_hash bytea,
    ADD COLUMN version integer NOT NULL DEFAULT 1,
    ADD COLUMN edit_hash bytea;
CREATE UNIQUE INDEX workout_save_key ON workout(user_id, save_key) WHERE save_key IS NOT NULL;

-- +goose Down
DROP INDEX workout_save_key;
ALTER TABLE workout DROP COLUMN save_key, DROP COLUMN save_hash, DROP COLUMN version, DROP COLUMN edit_hash;
