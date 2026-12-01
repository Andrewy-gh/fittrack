-- +goose Up
-- +goose StatementBegin
-- Treat a changed timestamp without a separate intent write as legacy.
-- A new writer can replace intent in the same transaction, without assigning date.
CREATE FUNCTION public.clear_workout_date_intent_on_date_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.date_intent := NULL;
    NEW.calendar_date := NULL;
    RETURN NEW;
END;
$$;
-- +goose StatementEnd
REVOKE ALL ON FUNCTION public.clear_workout_date_intent_on_date_change() FROM PUBLIC;

CREATE TRIGGER workout_clear_date_intent_on_date_change
BEFORE UPDATE OF date ON public.workout
FOR EACH ROW
WHEN (OLD.date IS DISTINCT FROM NEW.date AND OLD.date_intent IS NOT NULL)
EXECUTE FUNCTION public.clear_workout_date_intent_on_date_change();

-- +goose Down
DROP TRIGGER workout_clear_date_intent_on_date_change ON public.workout;
DROP FUNCTION public.clear_workout_date_intent_on_date_change();
