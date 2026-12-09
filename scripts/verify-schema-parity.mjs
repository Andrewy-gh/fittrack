import { execFileSync } from "node:child_process";
import { inspect, isDeepStrictEqual } from "node:util";

function parseCatalog(json) {
  // pg_sequence bounds are int64s; JSON.parse alone can round two different bounds to the same Number.
  const catalog = JSON.parse(json, (_, value, context) =>
    typeof value === "number" && !Number.isSafeInteger(value) ? BigInt(context.source) : value);
  if (!catalog || typeof catalog !== "object" || Array.isArray(catalog) || !Object.keys(catalog).length) {
    throw new Error("Expected a nonempty storage catalog object");
  }
  return catalog;
}

export function verifyCatalogs(migratedJSON, modelJSON) {
  const migrated = parseCatalog(migratedJSON);
  const model = parseCatalog(modelJSON);
  const differences = [];
  const show = value => value === undefined ? "<missing>" : inspect(value, { sorted: true, maxStringLength: null });
  function compare(path, left, right) {
    if (isDeepStrictEqual(left, right)) return;
    if (left && right && typeof left === "object" && typeof right === "object" && !Array.isArray(left) && !Array.isArray(right)) {
      for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
        compare(`${path}/${key}`, Object.hasOwn(left, key) ? left[key] : undefined, Object.hasOwn(right, key) ? right[key] : undefined);
      }
    } else {
      differences.push(`${path}: migrated=${show(left)}, schema.sql=${show(right)}`);
    }
  }
  compare("", migrated, model);
  if (differences.length) throw new Error(`Storage drift (reconcile schema.sql with migrations):\n${differences.join("\n")}`);
  return Object.keys(migrated).length;
}

function verifyStorage() {
  const [migrated, ...extra] = process.argv.slice(2);
  const { PGPORT, PGUSER, PGPASSWORD } = process.env;
  if (!/^[a-z0-9_-]+_test$/.test(migrated) || extra.length || !/^\d+$/.test(PGPORT) || !PGUSER || !PGPASSWORD) {
    throw new Error("Set PGPORT, PGUSER and PGPASSWORD for an owned disposable loopback cluster, then run: node scripts/verify-schema-parity.mjs MIGRATED_DB_test");
  }
  // Never inherit connection/service overrides or an ambient DATABASE_URL.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^PG/i.test(key)));
  Object.assign(env, { PGHOST: "127.0.0.1", PGPORT, PGUSER, PGPASSWORD, PGCLIENTENCODING: "UTF8" });
  const psql = (db, ...args) => execFileSync("psql", ["-X", "-w", "-v", "ON_ERROR_STOP=1", "-d", db, ...args], {
    cwd: new URL("../server/", import.meta.url), env, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"],
  });
  const version = psql(migrated, "-qAtc", "SHOW server_version_num").trim();
  if (version !== "170012") throw new Error(`Expected PostgreSQL 17.12 (170012), got ${version}`);

  // CREATE must succeed: never load schema.sql over an existing database. Both scratch DBs
  // belong to the caller's single-use cluster and are discarded with it, even on failure.
  const model = "fittrack_schema_model_test";
  const copy = "fittrack_schema_persistence_test";
  psql("postgres", "-c", `CREATE DATABASE ${model} TEMPLATE template0`);
  psql(model, "-f", "schema.sql");
  const catalog = db => psql(db, "-qAt", "-f", "scripts/schema-storage-catalog.sql");
  const count = verifyCatalogs(catalog(migrated), catalog(model));
  console.log(`Storage parity: ${count} catalog entries match.`);

  // A rollback does not undo nextval(). Keep the freshly migrated Go test DB untouched.
  psql("postgres", "-c", `CREATE DATABASE ${copy} TEMPLATE "${migrated}"`);
  for (const db of [copy, model]) {
    console.log(`Testing persistence on ${db}`);
    psql(db, "-f", "scripts/test-schema-persistence.sql");
  }
}

if (import.meta.main) {
  try { verifyStorage(); } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
