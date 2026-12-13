-- +goose Up
ALTER TABLE assistant_grant ADD COLUMN permission_version integer NOT NULL DEFAULT 1;

-- +goose Down
ALTER TABLE assistant_grant DROP COLUMN permission_version;
