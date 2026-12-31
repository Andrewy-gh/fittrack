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
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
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
goose -dir migrations postgres "$ADMIN_DATABASE_URL" up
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
