# Canonical storage schema verification

`schema.sql` is SQLC's storage model, not a deployment/bootstrap script.
Migrations remain authoritative for runtime security and schema history. Never
apply this file over an existing database. Do not renumber historical migrations,
fill numbering gaps, or remove indexes as part of schema reconciliation.

## Disposable comparison procedure

The `backend-test` CI job automates steps 2–5 on its PostgreSQL 17.12 service.
It compares the catalogs immediately after Goose migrations and before Go tests,
runs the persistence fixtures on the schema-built DB and a disposable copy of
the migrated DB (so Go tests see untouched sequences), and checks that pinned
sqlc regeneration leaves `server/internal/database` clean. Restricted-role RLS
tests still run separately in `fittrack_rls_test`.

To reproduce locally, follow [worktree isolation](../docs/worktrees.md). Use a fresh, uniquely owned,
tmpfs PostgreSQL **17.12** (`server_version_num = 170012`) container pinned to the documented image digest, only
when `127.0.0.1:55432` is free. Keep credentials in memory. Do not use an inherited
`DATABASE_URL`, production credentials, or an old PostgreSQL data directory.
Clean up only that container in `finally`, including on failure.

1. From the target checkout, with explicit local owner/runtime URLs and pinned
   Goose v3.24.3, run `node scripts/worktree.ts prepare --mode test --json`.
   Preparation must finish successfully before managed tests start: migration
   admission forbids setup beneath active runs. This applies every migration
   and provisions separate dev/test/rls/e2e databases.
2. Inside that **owned disposable cluster only**, create an additional empty
   database and load `server/schema.sql` using `psql -X -v ON_ERROR_STOP=1`.
3. Run `server/scripts/schema-storage-catalog.sql` through `psql -X -qAt
   -v ON_ERROR_STOP=1` in both the migrated test database and the schema-built
   database. Compare the parsed JSON objects by key/value, not output order.
   Any difference needs an explanation or repair; do not filter out a failing
   constraint/index. PostgreSQL's catalog, not source-text similarity, is the
   comparison boundary.
4. Run `server/scripts/test-schema-persistence.sql` through `psql -X
   -v ON_ERROR_STOP=1` in **both** databases. It checks accepted/rejected statuses,
   exact SQLSTATE and constraint identities, valid/missing draft parents,
   `ON DELETE SET NULL`, workout JSON arrays, exercise timestamp defaults and
   non-nullability, and duplicate-name rejection. Fixtures roll back; sequences
   can advance, so disposable databases are mandatory.
5. Run `make -C server sqlc` (SQLC v1.29.0), inspect generated diffs, and run managed
   Go build/vet and relevant repository tests. Run retained runtime-role SQL
   checks separately in the provisioned RLS database. Neither a skipped Go test
   nor a static grep substitutes for the two real-database checks above.

From the repository root, after step 1 and before starting any Go tests or
opening other connections to the migrated test DB:

```bash
# Supply PGUSER and PGPASSWORD for this disposable cluster's owner in your session.
# MIGRATED_TEST_DB is this checkout's prepared ft_<worktree-id>_test database name.
PGPORT=55432 node scripts/verify-schema-parity.mjs "$MIGRATED_TEST_DB"
bash scripts/ensure-sqlc.sh
make -C server sqlc
git status --porcelain -- server/internal/database  # expect no output
```

The Node script uses `psql` on PATH, connects only to loopback, and creates
`fittrack_schema_model_test` and `fittrack_schema_persistence_test`. It refuses
to reuse either scratch database; discard them with the owned cluster.

The catalog query compares table presence/kind/persistence; named column types,
nullability, defaults, collation and identity/generated flags; all checks,
foreign keys and unique/primary constraints (including validation/deferral);
all index definitions and readiness/validity/null-distinct semantics; and
sequence configuration and ownership. It does not compare OIDs, physical column
order, dropped-column slots, sequence current values, table data, or statistics:
these depend on creation order/history, not the intended storage contract.

### Deliberate boundaries, not silent parity claims

- Goose's `goose_db_version` and its sequence are bookkeeping, not application
  storage. They are the only named storage objects omitted by the catalog query.
- The SQLC file intentionally has no roles/owners/ACLs/default privileges, RLS
  flags/policies, or SQL functions. Those are **not equal** between these two
  databases. Deployments must use migrations plus
  `scripts/provision-runtime-role.sql`, never `schema.sql`.
- The migrated/provisioned database has RLS enabled on all 14 application tables,
  45 policies, and four functions: `current_user_id`,
  `lookup_stripe_customer_user_id`, `has_processed_stripe_webhook_event`, and
  `record_stripe_webhook_event`. The schema-built database has no such security
  setup. Verify the real security boundary with the retained
  `verify-runtime-role.sql` and `test-runtime-role.sql` as `fittrack_app` in the
  migrated RLS database; do not add duplicate security SQL to the SQLC model.
- This local cluster does not model Supabase extensions/services or pooler
  behavior, and the comparison makes no claim about deployed production state.

## Exercise catalog membership maintenance (A046 / D23)

`internal/exercisecatalog/catalog.json`, embedded by the server, is the current
membership authority. Historical migration 00033 is a snapshot, not a list to
edit. When membership changes, add a forward migration for the effective check
constraint and update `schema.sql` for SQLC. The full backend Go suite runs
`TestCatalogStorageMembership` against the migrated test database and loads
`schema.sql` in a rolled-back schema; PostgreSQL normalizes each check and
compares its literal membership set with the embedded IDs, independent of list
order. It also rejects a missing or unvalidated check and a non-nullable
column. The test accepts PostgreSQL's deparsed literal-array `ANY` shape and
its singleton equality form; other equivalent expression forms fail closed and require an explicit
maintenance decision. This is not a proof of arbitrary constraints, triggers,
deployed data, or production state.

From the repository root, run `node scripts/catalog-sql.mjs --write` to update
only the marked SQLC schema block, and `node scripts/catalog-sql.mjs --check`
to verify it without writing. CI runs the check and generator tests. For a new
forward migration, save `node scripts/catalog-sql.mjs --snippet` output as a
reviewed, frozen SQL snapshot in a **new** migration; it does not read JSON at
migration runtime. Never rewrite historical migrations. The snippet drops and
recreates the check; assess table locking and existing data before deployment.
Removing IDs can reject existing rows. A Down migration restoring an older list
can likewise fail after new IDs have been stored: plan data handling and an
explicit rollback policy rather than automatically deleting or reclassifying
records. The generated snippet intentionally contains no Down step.

This eliminates retyping the current SQLC and forward membership lists, but
migration creation, rollout and rollback still require human review. The
`reviewedMuscleRoles` map is intentionally partial and independently reviewed;
#373 checks its keys against the catalog, not completeness. Unlisted roles stay
unresolved. Run the membership test through the isolated worktree test profile,
not `-short`: it requires this checkout's managed test database name, native
ownership marker and owner. The explicitly marked GitHub Actions job uses its
own disposable CI service; there is no local 5432 fallback.
