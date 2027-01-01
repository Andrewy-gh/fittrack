-- +goose Up
-- Keep the ACL changes in Goose's transaction. Never target every object in
-- public: the schema can also contain platform-managed tables and routines.
-- +goose StatementBegin
DO $restrict$
DECLARE
    api_role name;
BEGIN
    FOR api_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated')
    LOOP
        EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE
            public.goose_db_version, public.users, public.workout,
            public.exercise, public."set", public.user_feature_access,
            public.ai_chat_conversation, public.ai_chat_message, public.ai_chat_run,
            public.ai_chat_stream_chunk, public.stripe_customers, public.stripe_subscriptions,
            public.stripe_webhook_events, public.ai_chat_trial_prompt_usage, public.user_training_profile,
            public.exercise_target, public.assistant_grant, public.assistant_draft,
            public.workout_timer
            FROM %I', api_role);

        EXECUTE format('REVOKE ALL PRIVILEGES ON SEQUENCE
            public.users_id_seq, public.workout_id_seq, public.exercise_id_seq,
            public.set_id_seq, public.user_feature_access_id_seq, public.ai_chat_conversation_id_seq,
            public.ai_chat_message_id_seq, public.ai_chat_run_id_seq
            FROM %I', api_role);
        -- Some older Goose metadata tables have no identity sequence.
        IF to_regclass('public.goose_db_version_id_seq') IS NOT NULL THEN
            EXECUTE format('REVOKE ALL PRIVILEGES ON SEQUENCE public.goose_db_version_id_seq FROM %I', api_role);
        END IF;

        EXECUTE format('REVOKE EXECUTE ON FUNCTION
            public.current_user_id(),
            public.lookup_stripe_customer_user_id(text),
            public.has_processed_stripe_webhook_event(text),
            public.record_stripe_webhook_event(text,text),
            public.clear_workout_date_intent_on_date_change(),
            public.next_workout_timer(),
            public.take_workout_timer(),
            public.workout_day(timestamptz,date,text)
            FROM %I', api_role);

        EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL ON TABLES FROM %I', current_user, api_role);
        EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', current_user, api_role);
        EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM %I', current_user, api_role);
    END LOOP;
END;
$restrict$;
-- +goose StatementEnd

-- 00053 and runtime provisioning grant fittrack_app EXECUTE explicitly.
REVOKE EXECUTE ON FUNCTION public.workout_day(timestamptz,date,text) FROM PUBLIC;

-- +goose Down
-- No safe universal prior ACL. Replay the pre-Up capture as documented in README.md.
SELECT 1;
