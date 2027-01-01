-- Disposable CI database, run as the migration owner. Check direct ACLs:
-- historical PUBLIC privileges can still exist until runtime provisioning.
BEGIN;
CREATE TABLE public.api_future_table (id int);
CREATE SEQUENCE public.api_future_seq;
CREATE FUNCTION public.api_future_fn() RETURNS int LANGUAGE sql AS 'SELECT 1';

DO $test$
DECLARE
    api_role name;
    problem text;
BEGIN
    FOR api_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated')
    LOOP
        -- Check direct entries even when PUBLIC already supplies the same privilege.
        SELECT object_name INTO problem FROM (
            SELECT c.relname::text AS object_name, c.relacl AS acl
            FROM pg_class c
            WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','p','S')
              AND c.relname IN (
                  'goose_db_version', 'users', 'workout', 'exercise', 'set', 'user_feature_access',
                  'ai_chat_conversation', 'ai_chat_message', 'ai_chat_run', 'ai_chat_stream_chunk',
                  'stripe_customers', 'stripe_subscriptions', 'stripe_webhook_events', 'ai_chat_trial_prompt_usage',
                  'user_training_profile', 'exercise_target', 'assistant_grant', 'assistant_draft', 'workout_timer',
                  'users_id_seq', 'workout_id_seq', 'exercise_id_seq', 'set_id_seq', 'user_feature_access_id_seq',
                  'ai_chat_conversation_id_seq', 'ai_chat_message_id_seq', 'ai_chat_run_id_seq',
                  'goose_db_version_id_seq', 'api_future_table', 'api_future_seq')
            UNION ALL
            SELECT 'users.user_id', col.attacl
            FROM pg_attribute col WHERE col.attrelid = 'public.users'::regclass AND col.attname = 'user_id'
            UNION ALL
            SELECT p.oid::regprocedure::text, p.proacl
            FROM pg_proc p
            WHERE p.pronamespace = 'public'::regnamespace
              AND p.oid IN (
                  'public.current_user_id()'::regprocedure,
                  'public.lookup_stripe_customer_user_id(text)'::regprocedure,
                  'public.has_processed_stripe_webhook_event(text)'::regprocedure,
                  'public.record_stripe_webhook_event(text,text)'::regprocedure,
                  'public.clear_workout_date_intent_on_date_change()'::regprocedure,
                  'public.next_workout_timer()'::regprocedure, 'public.take_workout_timer()'::regprocedure,
                  'public.workout_day(timestamptz,date,text)'::regprocedure, 'public.api_future_fn()'::regprocedure)
            UNION ALL
            SELECT 'default ' || d.defaclobjtype::text, d.defaclacl
            FROM pg_default_acl d
            WHERE d.defaclrole = current_user::regrole AND d.defaclnamespace = 'public'::regnamespace
              AND d.defaclobjtype IN ('r','S','f')
        ) objects CROSS JOIN LATERAL aclexplode(objects.acl) a
        WHERE a.grantee = api_role::regrole LIMIT 1;
        IF FOUND THEN
            RAISE EXCEPTION 'Direct grant remains for % on %', api_role, problem;
        END IF;
        IF has_table_privilege(api_role, 'public.workout', 'TRUNCATE')
           OR has_table_privilege(api_role, 'public.goose_db_version', 'SELECT, UPDATE, TRUNCATE')
           OR has_function_privilege(api_role, 'public.lookup_stripe_customer_user_id(text)', 'EXECUTE')
           OR has_function_privilege(api_role, 'public.workout_day(timestamptz,date,text)', 'EXECUTE') THEN
            RAISE EXCEPTION 'Sensitive API access remains for %', api_role;
        END IF;
    END LOOP;

    IF has_function_privilege('public', 'public.workout_day(timestamptz,date,text)', 'EXECUTE')
       OR NOT has_function_privilege('public', 'public.api_future_fn()', 'EXECUTE') THEN
        RAISE EXCEPTION 'Unexpected workout_day or global PUBLIC function access';
    END IF;

    IF to_regrole('fittrack_app') IS NOT NULL THEN
        IF NOT has_function_privilege('fittrack_app', 'public.workout_day(timestamptz,date,text)', 'EXECUTE')
           OR NOT has_function_privilege('fittrack_app', 'public.lookup_stripe_customer_user_id(text)', 'EXECUTE')
           OR NOT has_sequence_privilege('fittrack_app', 'public.workout_id_seq', 'USAGE')
           OR NOT has_table_privilege('fittrack_app', 'public.workout', 'INSERT') THEN
            RAISE EXCEPTION 'Runtime grants missing';
        END IF;
    END IF;

    IF to_regclass('public.api_managed_table') IS NOT NULL THEN
        IF NOT has_table_privilege('anon', 'public.api_managed_table', 'TRUNCATE')
           OR NOT has_sequence_privilege('authenticated', 'public.api_managed_seq', 'UPDATE')
           OR NOT has_function_privilege('anon', 'public.workout_day(integer)', 'EXECUTE')
           OR NOT has_table_privilege('service_role', 'public.workout', 'TRUNCATE')
           OR NOT has_sequence_privilege('service_role', 'public.workout_id_seq', 'UPDATE')
           OR NOT has_function_privilege('service_role', 'public.lookup_stripe_customer_user_id(text)', 'EXECUTE')
           OR NOT has_table_privilege('service_role', 'public.api_future_table', 'TRUNCATE')
           OR NOT has_sequence_privilege('service_role', 'public.api_future_seq', 'UPDATE')
           OR NOT EXISTS (
                SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a
                WHERE p.oid = 'public.api_future_fn()'::regprocedure AND a.grantee = 'service_role'::regrole
           ) OR NOT EXISTS (
                SELECT FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a
                WHERE d.defaclrole = 'service_role'::regrole AND d.defaclnamespace = 'public'::regnamespace
                  AND d.defaclobjtype = 'r' AND a.grantee = 'anon'::regrole
           ) THEN
            RAISE EXCEPTION 'Managed object, service_role grant, or unrelated default changed';
        END IF;
    END IF;
END;
$test$;
ROLLBACK;
