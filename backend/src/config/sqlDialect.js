const NOW_SQL = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

function bindValue(value) {
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === "boolean") {
    return value ? 1 : 0;
  }
  if (value === undefined) {
    return null;
  }
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return JSON.stringify(value);
  }
  return value;
}

function translateSql(sql, params = []) {
  let text = String(sql);
  text = text.replace(/\bILIKE\b/gi, "LIKE");
  text = text.replace(/\bBTRIM\s*\(/gi, "TRIM(");
  text = text.replace(/\bNOW\s*\(\s*\)/gi, NOW_SQL);
  text = text.replace(/([\w.]+)::date\b/gi, "date($1)");
  text = text.replace(/::(?:integer|int|text\[\]|text|jsonb|uuid|boolean)/gi, "");
  text = text.replace(
    /COUNT\(\*\)\s*FILTER\s*\(\s*WHERE\s+([^)]+)\)/gi,
    "SUM(CASE WHEN $1 THEN 1 ELSE 0 END)"
  );

  const ordered = [];

  text = text.replace(/=\s*ANY\(\$(\d+)\)/gi, (_, index) => {
    const value = params[Number(index) - 1];
    const list = Array.isArray(value) ? value : [value];
    if (list.length === 0) {
      return "IN (NULL)";
    }
    ordered.push(...list.map(bindValue));
    return `IN (${list.map(() => "?").join(", ")})`;
  });

  text = text.replace(/\$(\d+)/g, (_, index) => {
    ordered.push(bindValue(params[Number(index) - 1]));
    return "?";
  });

  return { sql: text, params: ordered };
}

module.exports = { translateSql, bindValue };
