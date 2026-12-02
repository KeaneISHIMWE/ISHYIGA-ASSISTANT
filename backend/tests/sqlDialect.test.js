const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { translateSql } = require("../src/config/sqlDialect");

describe("translateSql", () => {
  it("turns Postgres placeholders into sequential question marks", () => {
    const translated = translateSql("SELECT * FROM customers WHERE id = $1 AND name = $2", [
      "a",
      "b",
    ]);
    assert.equal(translated.sql, "SELECT * FROM customers WHERE id = ? AND name = ?");
    assert.deepEqual(translated.params, ["a", "b"]);
  });

  it("repeats a parameter that is used twice", () => {
    const translated = translateSql("WHERE $1 IS NULL OR digits = $1", ["2507"]);
    assert.equal(translated.sql, "WHERE ? IS NULL OR digits = ?");
    assert.deepEqual(translated.params, ["2507", "2507"]);
  });

  it("expands ANY lists and drops Postgres casts", () => {
    const translated = translateSql(
      "SELECT COUNT(*)::int AS total WHERE created_at::date = CURRENT_DATE AND tag = ANY($1::text[])",
      [["a", "b"]]
    );
    assert.match(translated.sql, /COUNT\(\*\) AS total/);
    assert.match(translated.sql, /date\(created_at\)/);
    assert.match(translated.sql, /IN \(\?, \?\)/);
    assert.deepEqual(translated.params, ["a", "b"]);
  });
});
