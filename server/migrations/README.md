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

## 00056 API grants and rollback

Run as the FitTrack object owner. Goose applies the revokes in one transaction.
The allowlist covers FitTrack tables, Goose metadata, their sequences and exact
function signatures through 00055. Missing API roles are skipped. The change
removes direct grants to `anon` and `authenticated`, including TRUNCATE and
execution of `lookup_stripe_customer_user_id(text)`. It also removes their
table, sequence and function defaults for the current migration role in
`public`. Other creators, schemas and global defaults are outside its scope.

Only `workout_day(timestamptz,date,text)` loses PUBLIC execution. The explicit
`fittrack_app` grant from 00053 or provisioning remains. Service, owner and
managed-object grants are untouched. Earlier PUBLIC grants and inherited
privileges can still confer access. Fresh databases still need restricted-role
provisioning. New functions still normally grant PUBLIC execution by default.

### Capture before upgrading

At 00055, pause other ACL and schema changes. Use the same database and owner
for capture, migration and recovery. From `server/`, use a new private file
outside version control. The generator is a read-only query. Keep its output
only if psql succeeds and review it before use.

```bash
umask 077
psql "$ADMIN_DATABASE_URL" -XqAt -v ON_ERROR_STOP=1 \
  -f scripts/capture-api-rollback.sql > "$ROLLBACK_FILE"
```

The output contains only affected owner-issued grants, column grants, grant
options, and schema defaults. It accounts for implicit PUBLIC function access
when an ACL is null. An empty result is valid on an already restricted database.
Resolve any delegated grant chains separately before rollout. The migration
uses PostgreSQL's restrictive revoke behavior and never cascades to other roles.

### Restore only if necessary

Prefer keeping the restriction when reverting application code. Down only
moves the Goose version back. It cannot infer which installations originally
granted access. To restore the previous ACLs, first ensure 00056 is the latest
applied migration and the captured grants still match the intended database.
Then run the following commands in order, stopping on error.

```bash
goose -dir migrations postgres "$ADMIN_DATABASE_URL" down
psql "$ADMIN_DATABASE_URL" -X -1 -v ON_ERROR_STOP=1 -f "$ROLLBACK_FILE"
```

Recapture at 00055 and compare the sorted SQL with the original. Never replay
a capture from another database or guess grants if the capture is missing.
Rollback can restore sensitive access. Reapplying 00056 restricts it again.

### Disposable CI checks

Run `bash scripts/test-runtime-provisioning.sh` only on a dedicated empty
PostgreSQL cluster with a superuser URL ending in `/fittrack_rls_test` (optional
query string). It creates and drops a separate `fittrack_rls_fresh` database,
then simulates hosted defaults, checks the upgrade before provisioning, replays
the exact rollback and repeats the upgrade with a provisioned runtime role.
The [ACL assertions](../scripts/test-api-grants.sql) create future objects in a
rolled-back transaction. The existing runtime isolation and webhook tests also
run under `SET ROLE fittrack_app`. Dispose of the whole CI cluster afterwards.
