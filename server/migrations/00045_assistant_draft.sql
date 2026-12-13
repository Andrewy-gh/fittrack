-- +goose Up
CREATE TABLE assistant_draft (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id varchar(256) NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    client_id text NOT NULL,
    fingerprint text NOT NULL,
    proposal jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (user_id, client_id, fingerprint)
);
ALTER TABLE assistant_draft ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_drafts ON assistant_draft USING (user_id = current_user_id())
    WITH CHECK (user_id = current_user_id());
REVOKE ALL ON assistant_draft FROM PUBLIC;

-- +goose StatementBegin
DO $$
DECLARE
    api_role TEXT;
BEGIN
    FOR api_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role') LOOP
        EXECUTE format('REVOKE ALL ON public.assistant_draft FROM %I', api_role);
    END LOOP;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fittrack_app') THEN
        GRANT SELECT, INSERT, DELETE ON assistant_draft TO fittrack_app;
    END IF;
END $$;
-- +goose StatementEnd

-- +goose Down
DROP TABLE assistant_draft;
