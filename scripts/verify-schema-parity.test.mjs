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

test("comparator fails closed on null vs missing, reordered arrays, and empty or malformed input", () => {
  const cases = [
    {
      name: "null vs missing property",
      migrated: '{"column:w.date":{"default":null}}',
      model: '{"column:w.date":{}}',
      pattern: /column:w\.date\/default: migrated=null, schema\.sql=<missing>/,
    },
    {
      name: "reordered array elements",
      migrated: '{"index:w.idx":{"columns":["a","b"]}}',
      model: '{"index:w.idx":{"columns":["b","a"]}}',
      pattern: /index:w\.idx\/columns: migrated=\[ 'a', 'b' \], schema\.sql=\[ 'b', 'a' \]/,
    },
    {
      name: "empty object",
      migrated: "{}",
      model: '{"table:w":{"kind":"r"}}',
      pattern: /Expected a nonempty storage catalog object/,
    },
    {
      name: "empty string",
      migrated: "",
      model: '{"table:w":{"kind":"r"}}',
      pattern: /Unexpected end of JSON input/,
    },
    {
      name: "malformed JSON",
      migrated: '{"table:w":',
      model: '{"table:w":{"kind":"r"}}',
      pattern: /Unexpected end of JSON input/,
    },
  ];
  for (const tc of cases) {
    assert.throws(() => verifyCatalogs(tc.migrated, tc.model), tc.pattern, tc.name);
  }
});
