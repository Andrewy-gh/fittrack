-- +goose Up
-- Each of these is the leading column of another index, which serves the same
-- lookups: set(user_id, exercise_id), workout(user_id, date) and the unique
-- exercise(user_id, name). They only added work to every write.
DROP INDEX IF EXISTS idx_set_user_id;
DROP INDEX IF EXISTS idx_workout_user_id;
DROP INDEX IF EXISTS idx_exercise_user_id;

-- +goose Down
CREATE INDEX idx_set_user_id ON "set"(user_id);
CREATE INDEX idx_workout_user_id ON workout(user_id);
CREATE INDEX idx_exercise_user_id ON exercise(user_id);
