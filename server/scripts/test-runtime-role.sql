-- Disposable test database only. Connect as fittrack_app after migrations and
-- provisioning; run with psql -X -v ON_ERROR_STOP=1. Fixture writes roll back,
-- but sequence values may advance. Never run against production.
BEGIN;

DO $$
DECLARE
    user_a CONSTANT TEXT := '__runtime_smoke_a__';
    user_b CONSTANT TEXT := '__runtime_smoke_b__';
    target_exercise INTEGER;
    workout_a INTEGER;
    workout_b INTEGER;
    visible_count BIGINT;
BEGIN
    IF current_user <> 'fittrack_app' THEN
        RAISE EXCEPTION 'connect as fittrack_app, not the migration owner';
    END IF;

    PERFORM set_config('app.current_user_id', user_a, true);
    INSERT INTO users (user_id) VALUES (user_a);
    INSERT INTO workout (user_id, date) VALUES (user_a, now()) RETURNING id INTO workout_a;
    UPDATE workout SET recommendation_context = '[{"readiness":"normal"}]'::jsonb WHERE id = workout_a;
    INSERT INTO stripe_customers (user_id, stripe_customer_id)
        VALUES (user_a, 'cus_runtime_smoke_a');

    INSERT INTO exercise (name, user_id) VALUES ('Bench', user_a) RETURNING id INTO target_exercise;
    INSERT INTO exercise_target (user_id, exercise_id, unit, reps) VALUES (user_a, target_exercise, 'lb', 5);
    UPDATE exercise_target SET reps = 6 WHERE exercise_id = target_exercise;
    INSERT INTO assistant_grant (user_id, client_id, redirect_uri, scope, timezone, access_hash, expires_at)
        VALUES (user_a, 'fixture', 'https://example.test/cb', 'profile:read', 'UTC', 'fixture-digest', now() + interval '1 minute');
    UPDATE assistant_grant SET last_used = now() WHERE user_id = user_a;
    INSERT INTO workout_timer(user_id,device_id,revision,due_at,delivery)
      VALUES (user_a, gen_random_uuid(), 1, now(), '{"kind":"rest"}');
    IF next_workout_timer() IS NOT NULL OR take_workout_timer() IS NOT NULL THEN
        RAISE EXCEPTION 'timer dispatch available in user context';
    END IF;
    INSERT INTO assistant_draft(user_id, client_id, fingerprint, proposal)
        VALUES (user_a, 'fixture', 'fixture', '{}'::jsonb);
    -- AI chat history and logged-weight queries resolve workout days here.
    PERFORM chat_workout_day(date, date_intent, calendar_date, 'UTC') FROM workout WHERE id = workout_a;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'chat workout-day query cannot see its own workout';
    END IF;
    PERFORM set_config('app.current_user_id', user_b, true);
    IF EXISTS (SELECT 1 FROM workout_timer) THEN
        RAISE EXCEPTION 'user B can see user A timers';
    END IF;
    PERFORM set_config('app.current_user_id', '', true);
    IF next_workout_timer() IS NULL OR take_workout_timer() IS DISTINCT FROM '{"kind":"rest"}'::jsonb
        OR take_workout_timer() IS NOT NULL THEN
        RAISE EXCEPTION 'timer dispatch must claim a due timer exactly once';
    END IF;
    PERFORM set_config('app.current_user_id', user_b, true);
    IF EXISTS (SELECT 1 FROM assistant_draft) THEN
        RAISE EXCEPTION 'user B can see user A proposals';
    END IF;
    IF EXISTS (SELECT 1 FROM exercise_target) OR EXISTS (SELECT 1 FROM assistant_grant) THEN
        RAISE EXCEPTION 'user B can see user A targets or grants';
    END IF;
    INSERT INTO users (user_id) VALUES (user_b);
    INSERT INTO workout (user_id, date) VALUES (user_b, now()) RETURNING id INTO workout_b;

    SELECT count(*) INTO visible_count FROM workout;
    IF visible_count <> 1 OR NOT EXISTS (SELECT 1 FROM workout WHERE id = workout_b) THEN
        RAISE EXCEPTION 'user B must see only their own workout';
    END IF;
    IF EXISTS (SELECT 1 FROM stripe_customers WHERE user_id = user_a) THEN
        RAISE EXCEPTION 'user B can read user A billing data';
    END IF;
    UPDATE workout SET notes = 'cross-user update' WHERE id = workout_a;
    IF FOUND THEN
        RAISE EXCEPTION 'user B can update user A workout';
    END IF;
    DELETE FROM workout WHERE id = workout_a;
    IF FOUND THEN
        RAISE EXCEPTION 'user B can delete user A workout';
    END IF;
    BEGIN
        INSERT INTO workout (user_id, date) VALUES (user_a, now());
        RAISE EXCEPTION 'user B can insert a workout for user A';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL; -- Expected RLS WITH CHECK rejection.
    END;

    PERFORM set_config('app.current_user_id', user_a, true);
    SELECT count(*) INTO visible_count FROM workout;
    IF visible_count <> 1 OR NOT EXISTS (SELECT 1 FROM workout WHERE id = workout_a) THEN
        RAISE EXCEPTION 'user A must see only their own workout';
    END IF;
    UPDATE workout SET notes = 'own update' WHERE id = workout_a;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'user A cannot update their own workout';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM exercise_target WHERE exercise_id=target_exercise AND reps=6) THEN
        RAISE EXCEPTION 'account target was not updated';
    END IF;
    DELETE FROM assistant_grant WHERE user_id=user_a AND last_used IS NOT NULL;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'owner could not revoke their grant';
    END IF;

    -- Unauthenticated webhooks may use narrow functions, not direct table access.
    PERFORM set_config('app.current_user_id', '', true);
    IF EXISTS (SELECT 1 FROM workout) OR EXISTS (SELECT 1 FROM stripe_customers) THEN
        RAISE EXCEPTION 'missing user context can read user data';
    END IF;
    IF public.lookup_stripe_customer_user_id('cus_runtime_smoke_a') IS DISTINCT FROM user_a THEN
        RAISE EXCEPTION 'metadata-free Stripe customer lookup failed';
    END IF;
    IF public.lookup_stripe_customer_user_id('cus_runtime_smoke_missing') IS NOT NULL THEN
        RAISE EXCEPTION 'unknown Stripe customer resolved to a user';
    END IF;
    IF public.has_processed_stripe_webhook_event('evt_runtime_smoke') THEN
        RAISE EXCEPTION 'unexpected existing webhook fixture';
    END IF;
    PERFORM public.record_stripe_webhook_event('evt_runtime_smoke', 'customer.subscription.updated');
    PERFORM public.record_stripe_webhook_event('evt_runtime_smoke', 'customer.subscription.updated');
    IF NOT public.has_processed_stripe_webhook_event('evt_runtime_smoke') THEN
        RAISE EXCEPTION 'webhook idempotency record was not persisted';
    END IF;
    BEGIN
        PERFORM 1 FROM public.stripe_webhook_events;
        RAISE EXCEPTION 'runtime role can read webhook events directly';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;
END $$;

ROLLBACK;
SELECT 'restricted runtime isolation and webhook smoke test passed' AS result;
