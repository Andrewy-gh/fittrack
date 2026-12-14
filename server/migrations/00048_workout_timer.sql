-- +goose Up
CREATE TABLE workout_timer (
    user_id varchar(256) NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    device_id uuid NOT NULL,
    revision bigint NOT NULL CHECK (revision > 0),
    due_at timestamptz,
    delivery jsonb,
    PRIMARY KEY (user_id, device_id),
    CHECK ((due_at IS NULL) = (delivery IS NULL))
);
CREATE INDEX workout_timer_pending ON workout_timer(due_at) WHERE due_at IS NOT NULL;
ALTER TABLE workout_timer ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_timers ON workout_timer USING (user_id = current_user_id())
    WITH CHECK (user_id = current_user_id());

-- Only the background dispatcher needs cross-user access. It can see the
-- next wake time or take a due delivery once, never list subscriptions.
-- +goose StatementBegin
CREATE FUNCTION public.next_workout_timer() RETURNS timestamptz
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT min(due_at) FROM public.workout_timer
    WHERE due_at IS NOT NULL AND coalesce(current_setting('app.current_user_id', true),'') = '';
$$;
-- +goose StatementEnd
-- +goose StatementBegin
CREATE FUNCTION public.take_workout_timer() RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
    WITH candidate AS (
        SELECT user_id, device_id, due_at, delivery FROM public.workout_timer
        WHERE due_at <= now() AND coalesce(current_setting('app.current_user_id', true),'') = ''
        ORDER BY due_at LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    UPDATE public.workout_timer t SET due_at = NULL, delivery = NULL
    FROM candidate c WHERE t.user_id = c.user_id AND t.device_id = c.device_id
    RETURNING CASE WHEN c.due_at > now() - interval '10 seconds' THEN c.delivery ELSE '{}'::jsonb END;
$$;
-- +goose StatementEnd

REVOKE ALL ON workout_timer FROM PUBLIC;
REVOKE ALL ON FUNCTION public.next_workout_timer(), public.take_workout_timer() FROM PUBLIC;
-- +goose StatementBegin
DO $$
DECLARE api_role TEXT;
BEGIN
    FOR api_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role') LOOP
        EXECUTE format('REVOKE ALL ON public.workout_timer FROM %I', api_role);
        EXECUTE format('REVOKE ALL ON FUNCTION public.next_workout_timer(), public.take_workout_timer() FROM %I', api_role);
    END LOOP;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fittrack_app') THEN
        GRANT SELECT, INSERT, UPDATE ON workout_timer TO fittrack_app;
        GRANT EXECUTE ON FUNCTION public.next_workout_timer(), public.take_workout_timer() TO fittrack_app;
    END IF;
END $$;
-- +goose StatementEnd

-- +goose Down
DROP FUNCTION public.take_workout_timer(), public.next_workout_timer();
DROP TABLE workout_timer;
