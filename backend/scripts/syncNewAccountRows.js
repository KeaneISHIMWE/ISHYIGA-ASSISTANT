const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("child_process");
const { pool } = require("../src/config/db");

const SCHEMA = "ishyiga_account";
const SECRET_COLUMN = /password|passwd|pwd|secret|token|cookie|\bpin\b|\botp\b|hash/i;
const PAGE_SIZE = 300;
const env = Object.fromEntries(
  fs
    .readFileSync(path.join(__dirname, "..", ".env"), "utf8")
    .split(/\r?\n/)
    .filter((line) => line && !line.startsWith("#") && line.includes("="))
    .map((line) => {
      const index = line.indexOf("=");
      return [line.slice(0, index), line.slice(index + 1)];
    })
);
const token = crypto.randomBytes(24).toString("hex");
const scriptName = `sync-export-${token.slice(0, 12)}.php`;
const remotePhp = `www/${scriptName}`;
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "ishyiga-sync-"));

function quoteIdent(name) {
  if (!/^[A-Za-z0-9_ ]+$/.test(String(name || ""))) {
    throw new Error(`Unsafe identifier: ${name}`);
  }
  return `"${String(name).replace(/"/g, "")}"`;
}

function ftp(args) {
  const result = spawnSync(
    "curl.exe",
    ["-sS", "--user", `${env.FTP_USER}:${env.FTP_PASSWORD}`, ...args],
    { encoding: "utf8" }
  );
  if (result.status !== 0) {
    throw new Error((result.stderr || "FTP command failed").slice(0, 200));
  }
}

const php = `<?php
set_time_limit(0);
ignore_user_abort(true);
if (!isset($_GET['token']) || $_GET['token'] !== '${token}') {
  header('HTTP/1.1 404 Not Found');
  exit;
}
$src = file_get_contents(dirname(__DIR__) . '/init.php');
preg_match("/'host'\\s*=>\\s*'([^']+)'/", $src, $host);
preg_match("/'username'\\s*=>\\s*'([^']+)'/", $src, $user);
preg_match("/'password'\\s*=>\\s*'([^']*)'/", $src, $pass);
preg_match("/'db'\\s*=>\\s*'([^']+)'/", $src, $db);
$mysqli = new mysqli($host[1], $user[1], $pass[1], $db[1]);
if ($mysqli->connect_error) {
  header('HTTP/1.1 500 Internal Server Error');
  echo 'connect-failed';
  exit;
}
$mysqli->set_charset('utf8');
$action = isset($_GET['action']) ? $_GET['action'] : '';
if ($action === 'tables') {
  $rows = array();
  $result = $mysqli->query('SHOW TABLES');
  while ($row = $result->fetch_row()) { $rows[] = $row[0]; }
  header('Content-Type: application/json');
  echo json_encode($rows);
  exit;
}
$table = isset($_GET['table']) ? $_GET['table'] : '';
if (!preg_match('/^[A-Za-z0-9_ ]+$/', $table)) {
  header('HTTP/1.1 400 Bad Request');
  echo 'bad-table';
  exit;
}
$safe = str_replace('\`', '', $table);
if ($action === 'ids') {
  $key = isset($_GET['key']) ? $_GET['key'] : '';
  if (!preg_match('/^[A-Za-z0-9_ ]+$/', $key)) {
    header('HTTP/1.1 400 Bad Request');
    echo 'bad-key';
    exit;
  }
  $keySql = '\`' . str_replace('\`', '', $key) . '\`';
  $result = $mysqli->query("SELECT {$keySql} AS id FROM \`{$safe}\`");
  $ids = array();
  while ($row = $result->fetch_assoc()) { $ids[] = (string) $row['id']; }
  header('Content-Type: application/json');
  echo json_encode($ids);
  exit;
}
if ($action === 'one') {
  $key = isset($_GET['key']) ? $_GET['key'] : '';
  $value = isset($_GET['value']) ? $_GET['value'] : '';
  if (!preg_match('/^[A-Za-z0-9_ ]+$/', $key) || strlen($value) > 200) {
    header('HTTP/1.1 400 Bad Request');
    echo 'bad-key';
    exit;
  }
  $columns = array();
  $meta = $mysqli->query("SHOW COLUMNS FROM \`{$safe}\`");
  while ($column = $meta->fetch_assoc()) {
    if (preg_match('/password|passwd|pwd|secret|token|cookie|pin|otp|hash/i', $column['Field'])) continue;
    $columns[] = $column['Field'];
  }
  $quoted = array();
  foreach ($columns as $column) { $quoted[] = '\`' . str_replace('\`', '', $column) . '\`'; }
  $keySql = '\`' . str_replace('\`', '', $key) . '\`';
  $escaped = $mysqli->real_escape_string($value);
  $sql = "SELECT " . implode(', ', $quoted) . " FROM \`{$safe}\` WHERE {$keySql} = '{$escaped}' LIMIT 1";
  $result = $mysqli->query($sql);
  $row = $result ? $result->fetch_assoc() : null;
  header('Content-Type: application/json');
  echo json_encode(array('row' => $row));
  exit;
}
if ($action === 'meta') {
  $countResult = $mysqli->query("SELECT COUNT(*) AS total FROM \`{$safe}\`");
  $countRow = $countResult->fetch_assoc();
  $columns = array();
  $meta = $mysqli->query("SHOW COLUMNS FROM \`{$safe}\`");
  while ($column = $meta->fetch_assoc()) {
    if (preg_match('/password|passwd|pwd|secret|token|cookie|pin|otp|hash/i', $column['Field'])) continue;
    $columns[] = array('name' => $column['Field'], 'key' => $column['Key'], 'extra' => $column['Extra']);
  }
  header('Content-Type: application/json');
  echo json_encode(array('count' => (int) $countRow['total'], 'columns' => $columns));
  exit;
}
$after = isset($_GET['after']) ? (int) $_GET['after'] : 0;
$limit = isset($_GET['limit']) ? min(500, max(1, (int) $_GET['limit'])) : 300;
$key = isset($_GET['key']) ? $_GET['key'] : '';
if (!preg_match('/^[A-Za-z0-9_ ]+$/', $key)) {
  header('HTTP/1.1 400 Bad Request');
  echo 'bad-key';
  exit;
}
$columns = array();
$meta = $mysqli->query("SHOW COLUMNS FROM \`{$safe}\`");
while ($column = $meta->fetch_assoc()) {
  if (preg_match('/password|passwd|pwd|secret|token|cookie|pin|otp|hash/i', $column['Field'])) continue;
  $columns[] = $column['Field'];
}
$quoted = array();
foreach ($columns as $column) { $quoted[] = '\`' . str_replace('\`', '', $column) . '\`'; }
$keySql = '\`' . str_replace('\`', '', $key) . '\`';
$sql = "SELECT " . implode(', ', $quoted) . " FROM \`{$safe}\` WHERE {$keySql} > {$after} ORDER BY {$keySql} ASC LIMIT {$limit}";
$result = $mysqli->query($sql);
$rows = array();
$next = $after;
while ($row = $result->fetch_assoc()) {
  $rows[] = $row;
  $next = (int) $row[$key];
}
header('Content-Type: application/json');
echo json_encode(array('columns' => $columns, 'rows' => $rows, 'next' => $next));
`;

function cell(value) {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  return String(value);
}

async function callJson(base, query) {
  const response = await fetch(`${base}?token=${token}&${query}`);
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${query} failed ${response.status} ${text.slice(0, 180)}`);
  }
  return JSON.parse(text);
}

async function postgresCount(tableName) {
  const result = await pool.query(
    `SELECT COUNT(*)::int AS total FROM ${quoteIdent(SCHEMA)}.${quoteIdent(tableName)}`
  );
  return result.rows[0].total;
}

async function postgresColumns(tableName) {
  const result = await pool.query(
    `SELECT column_name AS "columnName" FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2`,
    [SCHEMA, tableName]
  );
  return new Set(result.rows.map((row) => row.columnName));
}

async function postgresMax(tableName, key) {
  const result = await pool.query(
    `SELECT MAX(CASE WHEN ${quoteIdent(key)} ~ '^[0-9]+$' THEN ${quoteIdent(key)}::bigint END) AS max_id FROM ${quoteIdent(SCHEMA)}.${quoteIdent(tableName)}`
  );
  return Number(result.rows[0].max_id || 0);
}

async function existingKeys(tableName, key) {
  const result = await pool.query(
    `SELECT ${quoteIdent(key)} AS id FROM ${quoteIdent(SCHEMA)}.${quoteIdent(tableName)}`
  );
  return new Set(result.rows.map((row) => cell(row.id)));
}

async function insertRows(tableName, columns, rows) {
  const client = await pool.connect();
  try {
    const batchSize = 100;
    for (let offset = 0; offset < rows.length; offset += batchSize) {
      const batch = rows.slice(offset, offset + batchSize);
      const values = [];
      const tuples = batch.map((row, rowIndex) => {
        const placeholders = columns.map((column, columnIndex) => {
          values.push(cell(row[column]));
          return `$${rowIndex * columns.length + columnIndex + 1}`;
        });
        return `(${placeholders.join(", ")})`;
      });
      await client.query(
        `INSERT INTO ${quoteIdent(SCHEMA)}.${quoteIdent(tableName)} (${columns
          .map((column) => quoteIdent(column))
          .join(", ")}) VALUES ${tuples.join(", ")}`,
        values
      );
    }
  } finally {
    client.release();
  }
}

async function main() {
  const localPhp = path.join(workDir, scriptName);
  fs.writeFileSync(localPhp, php);
  ftp(["-T", localPhp, `ftp://${env.FTP_HOST}/${remotePhp}`]);
  const base = `https://ishyiga.net/${scriptName}`;
  const sourceTables = await callJson(base, "action=tables");
  const targetResult = await pool.query(
    `SELECT table_name AS "tableName" FROM information_schema.tables WHERE table_schema = $1`,
    [SCHEMA]
  );
  const shared = sourceTables.filter((name) =>
    targetResult.rows.some((row) => row.tableName === name)
  );

  for (const tableName of shared) {
    const meta = await callJson(base, `action=meta&table=${encodeURIComponent(tableName)}`);
    const localCount = await postgresCount(tableName);
    const keyColumn = meta.columns.find(
      (column) => column.key === "PRI" && /auto_increment/i.test(column.extra || "")
    );
    if (meta.count === localCount) {
      console.log(JSON.stringify({ table: tableName, mysql: meta.count, postgres: localCount, inserted: 0, duplicates: meta.count }));
      continue;
    }
    if (!keyColumn) {
      const primary = meta.columns.find((column) => column.key === "PRI");
      if (!primary || meta.count > 20000) {
        console.log(JSON.stringify({ table: tableName, mysql: meta.count, postgres: localCount, skipped: "no_increment_key" }));
        continue;
      }
      const targetColumns = await postgresColumns(tableName);
      const columns = meta.columns
        .map((column) => column.name)
        .filter((name) => targetColumns.has(name) && !SECRET_COLUMN.test(name));
      const sourceIds = await callJson(
        base,
        `action=ids&table=${encodeURIComponent(tableName)}&key=${encodeURIComponent(primary.name)}`
      );
      const seen = await existingKeys(tableName, primary.name);
      const missing = sourceIds.filter((id) => id && !seen.has(String(id)));
      let inserted = 0;
      for (const id of missing) {
        const page = await callJson(
          base,
          `action=one&table=${encodeURIComponent(tableName)}&key=${encodeURIComponent(primary.name)}&value=${encodeURIComponent(id)}`
        );
        if (!page.row) {
          continue;
        }
        await insertRows(tableName, columns, [page.row]);
        inserted += 1;
      }
      const postgres = await postgresCount(tableName);
      console.log(JSON.stringify({
        table: tableName,
        mysql: meta.count,
        postgres,
        duplicates: sourceIds.length - missing.length,
        inserted,
      }));
      continue;
    }
    const targetColumns = await postgresColumns(tableName);
    if (!targetColumns.has(keyColumn.name)) {
      console.log(JSON.stringify({ table: tableName, skipped: "key_missing_on_postgres" }));
      continue;
    }
    const columns = meta.columns.map((column) => column.name).filter((name) => targetColumns.has(name) && !SECRET_COLUMN.test(name));
    const seen = await existingKeys(tableName, keyColumn.name);
    let after = await postgresMax(tableName, keyColumn.name);
    let inserted = 0;
    let duplicates = 0;
    for (;;) {
      const page = await callJson(
        base,
        `action=rows&table=${encodeURIComponent(tableName)}&key=${encodeURIComponent(keyColumn.name)}&after=${after}&limit=${PAGE_SIZE}`
      );
      if (!page.rows.length) {
        break;
      }
      const fresh = [];
      for (const row of page.rows) {
        const id = cell(row[keyColumn.name]);
        if (seen.has(id)) {
          duplicates += 1;
          continue;
        }
        seen.add(id);
        fresh.push(row);
      }
      if (fresh.length) {
        await insertRows(tableName, columns, fresh);
        inserted += fresh.length;
      }
      if (page.next <= after) {
        break;
      }
      after = page.next;
    }
    const postgres = await postgresCount(tableName);
    console.log(JSON.stringify({ table: tableName, mysql: meta.count, postgres, duplicates, inserted }));
  }
}

main()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      ftp(["-Q", `DELE ${remotePhp}`, `ftp://${env.FTP_HOST}/`]);
      ftp(["-Q", "DELE sync-export/6664da961cd8958a280c50f3c967e56201c5e57d.csv", `ftp://${env.FTP_HOST}/`]);
    } catch (_error) {
      console.error("Could not remove every temporary export file");
    }
    fs.rmSync(workDir, { recursive: true, force: true });
    await pool.end();
  });
