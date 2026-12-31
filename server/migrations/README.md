# Database Migrations

This directory holds the PostgreSQL schema migrations for the server. Migrations are managed with [Goose](https://github.com/pressly/goose) and are applied in numeric order.

## File Conventions

- Keep filenames zero-padded and sequential, for example `00015_add_example_column.sql`.
- Write both `-- +goose Up` and `-- +goose Down` sections so rollbacks stay possible during development.
- Prefer small, focused migrations. If a change needs data backfill or follow-up constraints, split that into a separate migration.

## Common Commands

Run these from the `server` directory (see [Makefile](../Makefile)):

```bash
make migrate-create NAME=add_example_column
make migrate-up
make migrate-down
```

`make migrate-up` and `make migrate-down` load `DATABASE_URL` from `server/setenv.sh`.

## Rollback

Deployed queries call database functions, so rollback order matters:

- Keep `00038` and `00039` installed when rolling back the app. Reversing `00038` deletes the workout days users chose.
- Before reversing `00053`, roll back the app and wait until no newer instance is serving. Its queries call `workout_day`.
- Keep `00055` installed when rolling back the app. Reversing it deletes the muscles users chose.
- Reverse `00054` before rolling the app back to a release without `00053`. Those releases call `chat_workout_day`.

## Runtime Privileges

Migrations run as the owning/admin role; production queries run as restricted `fittrack_app`. See [production triage](../../docs/production-triage.md) for credential locations and rollout guidance. Do not use the runtime credential to run Goose.

[Runtime provisioning](../scripts/provision-runtime-role.sql) runs in its own transaction. Run it standalone with `psql -X -v ON_ERROR_STOP=1 -f` or as one pgx Exec, not inside a caller transaction. Production deploys run Goose, not provisioning.

Provisioning resets existing grants for `PUBLIC` and `fittrack_app` and clears their schema-specific defaults for the migration owner. This cannot cancel global defaults: PostgreSQL normally grants `EXECUTE` on new functions to `PUBLIC`. Revoke it explicitly in the creating migration for restricted functions.

For each new runtime object:

1. Enable RLS and add the appropriate user policies for user-owned tables.
2. Grant only required operations to `fittrack_app` in the migration, including sequence `USAGE` and function `EXECUTE` where needed. Guard grants with a role-existence check so fresh databases can migrate before provisioning creates the role.
3. Update the provisioning script's explicit allowlist too; rerunning it resets existing grants. Do not grant broad access to `PUBLIC` or use blanket default grants.
4. Keep `SECURITY DEFINER` functions narrowly scoped, pin their search path, and revoke default `PUBLIC` execution. Webhook idempotency tables remain inaccessible directly.
5. Extend the restricted-role smoke test for the new behavior. Verify both a fresh migration/provisioning path and an upgrade with the role already provisioned; the latter catches missing migration grants that fresh provisioning can hide.

CI uses a separate disposable `fittrack_rls_test` database, [tests webhook restrictions under simulated API grants and provisioning rollback](../scripts/test-runtime-provisioning.sh), then connects as `fittrack_app` to run [role verification](../scripts/verify-runtime-role.sql), [two-user and webhook smoke tests](../scripts/test-runtime-role.sql), and the app's connection-context integration test. The SQL smoke test rolls back its fixtures but can advance sequences; never run it against production.

For the authoritative schema history, read the migration files themselves rather than maintaining a per-file summary here.
