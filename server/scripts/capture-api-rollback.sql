-- At v55, as the migration role: psql -XqAt -v ON_ERROR_STOP=1 -f ... > restore.sql
-- Read-only. Emit one statement per actual grant, including implicit function ACLs.
WITH relations AS (
    SELECT c.oid, c.relname, c.relacl, c.relowner,
           CASE WHEN c.relkind = 'S' THEN 'SEQUENCE' ELSE 'TABLE' END AS kind
    FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace
      AND ((c.relkind IN ('r', 'p') AND c.relname IN (
            'goose_db_version', 'users', 'workout', 'exercise',
            'set', 'user_feature_access', 'ai_chat_conversation', 'ai_chat_message',
            'ai_chat_run', 'ai_chat_stream_chunk', 'stripe_customers', 'stripe_subscriptions',
            'stripe_webhook_events', 'ai_chat_trial_prompt_usage', 'user_training_profile', 'exercise_target',
            'assistant_grant', 'assistant_draft', 'workout_timer'))
        OR (c.relkind = 'S' AND c.relname IN (
            'users_id_seq', 'workout_id_seq', 'exercise_id_seq',
            'set_id_seq', 'user_feature_access_id_seq', 'ai_chat_conversation_id_seq',
            'ai_chat_message_id_seq', 'ai_chat_run_id_seq', 'goose_db_version_id_seq')))
), functions(signature) AS (
    VALUES ('public.current_user_id()'),
           ('public.lookup_stripe_customer_user_id(text)'),
           ('public.has_processed_stripe_webhook_event(text)'),
           ('public.record_stripe_webhook_event(text,text)'),
           ('public.clear_workout_date_intent_on_date_change()'),
           ('public.next_workout_timer()'),
           ('public.take_workout_timer()'),
           ('public.workout_day(timestamptz,date,text)')
), grants AS (
    SELECT format('%s public.%I', r.kind, r.relname) AS target, '' AS prefix,
           a.privilege_type AS privilege, a.grantee, a.is_grantable
    FROM relations r CROSS JOIN LATERAL aclexplode(r.relacl) a
    WHERE a.grantee <> r.relowner AND a.grantor = r.relowner

    UNION ALL
    -- Table-level REVOKE also removes the corresponding column grants.
    SELECT format('TABLE public.%I', r.relname), '',
           format('%s (%I)', a.privilege_type, col.attname), a.grantee, a.is_grantable
    FROM relations r JOIN pg_attribute col ON col.attrelid = r.oid
    CROSS JOIN LATERAL aclexplode(col.attacl) a
    WHERE col.attnum > 0 AND NOT col.attisdropped
      AND a.grantee <> r.relowner AND a.grantor = r.relowner

    UNION ALL
    SELECT 'FUNCTION ' || f.signature, '', a.privilege_type, a.grantee, a.is_grantable
    FROM functions f JOIN pg_proc p ON p.oid = to_regprocedure(f.signature)
    CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    WHERE a.grantor = p.proowner AND a.grantee <> p.proowner


    UNION ALL
    SELECT CASE d.defaclobjtype WHEN 'r' THEN 'TABLES' WHEN 'S' THEN 'SEQUENCES' WHEN 'f' THEN 'FUNCTIONS' END,
           format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public ', current_user),
           a.privilege_type, a.grantee, a.is_grantable
    FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a
    WHERE d.defaclrole = current_user::regrole AND d.defaclnamespace = 'public'::regnamespace
      AND d.defaclobjtype IN ('r', 'S', 'f') AND a.grantee <> 0
)
SELECT format('%sGRANT %s ON %s TO %s%s;', g.prefix, g.privilege, g.target,
              CASE WHEN g.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(r.rolname) END,
              CASE WHEN g.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END)
FROM grants g LEFT JOIN pg_roles r ON r.oid = g.grantee
WHERE (g.grantee = 0 AND g.target = 'FUNCTION public.workout_day(timestamptz,date,text)') OR r.rolname IN ('anon', 'authenticated')
ORDER BY 1;
