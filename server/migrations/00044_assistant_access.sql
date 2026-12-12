-- +goose Up
CREATE TABLE exercise_target (
    user_id varchar(256) NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    exercise_id integer NOT NULL REFERENCES exercise(id) ON DELETE CASCADE,
    weight double precision CHECK (weight BETWEEN 0 AND 1000000),
    unit text NOT NULL CHECK (unit IN ('kg','lb')),
    reps integer CHECK (reps BETWEEN 0 AND 1000000),
    frequency integer CHECK (frequency BETWEEN 0 AND 1000000),
    version integer NOT NULL DEFAULT 1,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, exercise_id)
);
ALTER TABLE exercise_target ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_targets ON exercise_target USING (user_id = current_user_id())
    WITH CHECK (user_id = current_user_id() AND EXISTS (
        SELECT 1 FROM exercise e WHERE e.id = exercise_id AND e.user_id = current_user_id()
    ));
REVOKE ALL ON exercise_target FROM PUBLIC;

CREATE TABLE assistant_grant (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id varchar(256) NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    client_id text NOT NULL,
    redirect_uri text NOT NULL,
    scope text NOT NULL,
    timezone text NOT NULL,
    challenge text,
    code_hash text UNIQUE,
    access_hash text UNIQUE,
    refresh_hash text UNIQUE,
    spent_refresh text[] NOT NULL DEFAULT '{}',
    access_until timestamptz,
    expires_at timestamptz NOT NULL,
    last_used timestamptz
);
CREATE INDEX assistant_grant_owner ON assistant_grant(user_id);
ALTER TABLE assistant_grant ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_grants ON assistant_grant USING (user_id = current_user_id())
    WITH CHECK (user_id = current_user_id());
-- Only a matching credential can locate its owner before the user context exists.
CREATE POLICY credential_lookup ON assistant_grant FOR SELECT USING (
    nullif(current_setting('app.assistant_digest', true), '') IN (code_hash, access_hash, refresh_hash)
    OR nullif(current_setting('app.assistant_digest', true), '') = ANY(spent_refresh)
);
REVOKE ALL ON assistant_grant FROM PUBLIC;

-- +goose StatementBegin
DO $$
DECLARE
    api_role TEXT;
BEGIN
    -- Hosted Postgres can apply explicit Data API defaults to new public tables.
    FOR api_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role') LOOP
        EXECUTE format('REVOKE ALL ON public.exercise_target, public.assistant_grant FROM %I', api_role);
    END LOOP;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fittrack_app') THEN
        GRANT SELECT, INSERT, UPDATE ON exercise_target TO fittrack_app;
        GRANT SELECT, INSERT, UPDATE, DELETE ON assistant_grant TO fittrack_app;
    END IF;
END $$;
-- +goose StatementEnd
-- +goose Down
DROP TABLE assistant_grant;
DROP TABLE exercise_target;
