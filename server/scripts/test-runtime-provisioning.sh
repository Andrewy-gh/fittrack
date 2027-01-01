#!/usr/bin/env bash
# Disposable CI cluster only: creates cluster roles and modifies the migrated schema.
set -euo pipefail

admin() { psql "$ADMIN_DATABASE_URL" -X -v ON_ERROR_STOP=1 "$@"; }
admin <<'SQL'
DO $$
BEGIN
    IF current_database() <> 'fittrack_rls_test' THEN
        RAISE EXCEPTION 'Expected the disposable CI database';
    END IF;
END $$;
SQL

# Rehearse a clean install before any API or runtime role exists. Only drop a
# database that this invocation created on the disposable cluster.
base=${ADMIN_DATABASE_URL%%\?*}
[[ $base == */fittrack_rls_test ]] || { echo "Expected the CI database URL" >&2; exit 1; }
fresh_url="${base%/*}/fittrack_rls_fresh${ADMIN_DATABASE_URL#"$base"}"
admin -c 'CREATE DATABASE fittrack_rls_fresh'
drop_fresh() { admin -c 'DROP DATABASE fittrack_rls_fresh'; }
trap drop_fresh EXIT
goose -dir migrations postgres "$fresh_url" up-to 56
psql "$fresh_url" -X -v ON_ERROR_STOP=1 -f scripts/test-api-grants.sql
goose -dir migrations postgres "$fresh_url" down
# Down cannot safely infer grants, even the original PUBLIC EXECUTE.
psql "$fresh_url" -X -v ON_ERROR_STOP=1 -f scripts/test-api-grants.sql
drop_fresh
trap - EXIT

admin <<'SQL'
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
SQL

# Upgrade through the webhook lockdown with existing direct grants. Production
# runs Goose alone, so check before provisioning can repair a missed revoke.
goose -dir migrations postgres "$ADMIN_DATABASE_URL" up-to 27
# Unlike SELECT, TRUNCATE was not already granted through PUBLIC at v27.
admin <<'SQL'
DO $$
BEGIN
    IF NOT has_table_privilege('anon', 'public.stripe_webhook_events', 'TRUNCATE') THEN
        RAISE EXCEPTION 'Expected an API grant before the webhook migration';
    END IF;
END $$;
SQL
goose -dir migrations postgres "$ADMIN_DATABASE_URL" up-to 55
admin <<'SQL'
DO $$
DECLARE
    api_role text;
BEGIN
    FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
        IF has_table_privilege(api_role, 'public.stripe_webhook_events', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
           OR has_function_privilege(api_role, 'public.has_processed_stripe_webhook_event(text)', 'EXECUTE')
           OR has_function_privilege(api_role, 'public.record_stripe_webhook_event(text,text)', 'EXECUTE') THEN
            RAISE EXCEPTION 'Goose left webhook access for %', api_role;
        END IF;
    END LOOP;
END $$;

-- Same schema and same owner, but outside the FitTrack allowlist.
CREATE TABLE public.api_managed_table (id int);
CREATE SEQUENCE public.api_managed_seq;
CREATE FUNCTION public.workout_day(integer) RETURNS int LANGUAGE sql AS 'SELECT 1';
REVOKE EXECUTE ON FUNCTION public.workout_day(integer) FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE service_role IN SCHEMA public GRANT SELECT ON TABLES TO anon;

-- Exercise a partial ACL, column privileges, and grant options on rollback.
REVOKE ALL ON public.users FROM anon;
GRANT SELECT (user_id) ON public.users TO anon WITH GRANT OPTION;
GRANT USAGE ON SEQUENCE public.workout_id_seq TO authenticated WITH GRANT OPTION;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO authenticated WITH GRANT OPTION;
SQL

capture() { admin -qAt -f scripts/capture-api-rollback.sql; }
before=$(capture)
[[ $before == *'GRANT TRUNCATE ON TABLE public.goose_db_version TO anon;'* &&
   $before == *'GRANT SELECT (user_id) ON TABLE public.users TO anon WITH GRANT OPTION;'* &&
   $before == *'GRANT EXECUTE ON FUNCTION public.lookup_stripe_customer_user_id(text) TO authenticated;'* &&
   $before == *'GRANT USAGE ON SEQUENCE public.workout_id_seq TO authenticated WITH GRANT OPTION;'* &&
   $before == *'GRANT EXECUTE ON FUNCTION public.workout_day(timestamptz,date,text) TO PUBLIC;'* &&
   $before == *'IN SCHEMA public GRANT SELECT ON TABLES TO authenticated WITH GRANT OPTION;'* &&
   $before != *'api_managed'* && $before != *'TO service_role'* ]] ||
    { echo "Unexpected v55 rollback capture" >&2; exit 1; }

goose -dir migrations postgres "$ADMIN_DATABASE_URL" up-to 56
admin -f scripts/test-api-grants.sql
admin <<'SQL'
DO $$
BEGIN
    IF NOT has_function_privilege('public', 'public.current_user_id()', 'EXECUTE')
       OR NOT has_table_privilege('public', 'public.workout', 'SELECT')
       OR NOT has_sequence_privilege('public', 'public.workout_id_seq', 'USAGE') THEN
        RAISE EXCEPTION 'Goose removed unrelated PUBLIC privileges';
    END IF;
END $$;
SQL
after=$(capture)
[[ -z $after ]] || { echo "Goose left grants targeted by v56" >&2; exit 1; }

goose -dir migrations postgres "$ADMIN_DATABASE_URL" down
admin -f scripts/test-api-grants.sql
admin -1 -f - <<< "$before"
restored=$(capture)
[[ $restored == "$before" ]] || { echo "Grant rollback mismatch" >&2; exit 1; }

admin <<'SQL'
-- Fresh provisioning must independently remove direct grants as well.
GRANT ALL ON public.stripe_webhook_events TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.has_processed_stripe_webhook_event(text),
    public.record_stripe_webhook_event(text,text) TO anon, authenticated, service_role;

-- Force a late allowlist failure after role creation and the blanket revokes.
ALTER FUNCTION public.workout_day(timestamptz,date,text) RENAME TO missing_workout_day;
SQL
if failure=$(admin -v VERBOSITY=verbose -f scripts/provision-runtime-role.sql 2>&1); then
    echo 'Provisioning unexpectedly succeeded without workout_day' >&2
    exit 1
fi
if [[ $failure != *'42883:'*workout_day* ]]; then
    echo 'Expected the missing workout_day function to abort provisioning' >&2
    exit 1
fi
admin <<'SQL'
DO $$
BEGIN
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'fittrack_app') THEN
        RAISE EXCEPTION 'Failed provisioning left a partial runtime role';
    END IF;
END $$;
ALTER FUNCTION public.missing_workout_day(timestamptz,date,text) RENAME TO workout_day;
SQL
admin -f scripts/provision-runtime-role.sql

# Repeat the upgrade with the actual v55 runtime ACLs. No post-up repair.
goose -dir migrations postgres "$ADMIN_DATABASE_URL" up-to 56
admin -f scripts/test-api-grants.sql
goose -dir migrations postgres "$ADMIN_DATABASE_URL" up

admin -c 'SET ROLE fittrack_app' -f scripts/verify-runtime-role.sql -f scripts/test-runtime-role.sql
