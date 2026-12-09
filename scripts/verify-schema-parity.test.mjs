import assert from "node:assert/strict";
import { test } from "node:test";
import { verifyCatalogs } from "./verify-schema-parity.mjs";

test("catalog equality ignores object key order at every level", () => {
  const migrated = '{"table:w":{"kind":"r","persistence":"p"},"index:w.pk":{"valid":true}}';
  const model = '{"index:w.pk":{"valid":true},"table:w":{"persistence":"p","kind":"r"}}';
  assert.equal(verifyCatalogs(migrated, model), 2);
});

test("drift report identifies missing and extra objects and nested value differences together", () => {
  const migrated = '{"column:w.date":{"not_null":true},"table:old":{},"sequence:w_seq":{"max":9223372036854775807}}';
  const model = '{"column:w.date":{"not_null":false},"table:new":{},"sequence:w_seq":{"max":9223372036854775806}}';
  assert.throws(() => verifyCatalogs(migrated, model), error => {
    assert.match(error.message, /column:w\.date\/not_null: migrated=true, schema\.sql=false/);
    assert.match(error.message, /table:old: migrated=\{\}, schema\.sql=<missing>/);
    assert.match(error.message, /table:new: migrated=<missing>, schema\.sql=\{\}/);
    assert.match(error.message, /sequence:w_seq\/max: migrated=9223372036854775807n, schema\.sql=9223372036854775806n/);
    return true;
  });
});
