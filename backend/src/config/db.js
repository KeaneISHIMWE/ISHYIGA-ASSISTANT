const { Pool } = require("pg");
const { env } = require("./env");
const { logger } = require("../utils/logger");
const { resolvePoolSsl } = require("./dbSsl");
const { translateSql } = require("./sqlDialect");

let pool;

function d1Database() {
  return globalThis.__ISHYIGA_D1 || null;
}

function createD1Pool(database) {
  return {
    async query(sql, params = []) {
      const translated = translateSql(sql, params);
      const statement = database.prepare(translated.sql);
      const bound =
        translated.params.length > 0
          ? statement.bind(...translated.params)
          : statement;
      const reading =
        /^\s*(select|with|pragma)\b/i.test(translated.sql) ||
        /\breturning\b/i.test(translated.sql);
      if (reading) {
        const result = await bound.all();
        const rows = result.results || [];
        return { rows, rowCount: rows.length };
      }
      const result = await bound.run();
      return { rows: [], rowCount: result.meta ? result.meta.changes : 0 };
    },
    async end() {},
  };
}

function getPool() {
  const database = d1Database();
  if (database) {
    return createD1Pool(database);
  }

  if (!pool) {
    const connectionString = process.env.DATABASE_URL || env.databaseUrl;
    pool = new Pool({
      connectionString,
      ssl: resolvePoolSsl(connectionString, env.nodeEnv),
      max: process.env.CLOUDFLARE_WORKER === "1" ? 5 : 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });

    pool.on("error", (error) => {
      logger.error("Unexpected database pool error", {
        message: error.message,
      });
    });
  }

  return pool;
}

async function closePool() {
  if (d1Database() || !pool) {
    return;
  }

  const current = pool;
  pool = null;
  await current.end().catch(() => {});
}

const poolProxy = new Proxy(
  {},
  {
    get(_target, property) {
      const value = getPool()[property];
      return typeof value === "function" ? value.bind(getPool()) : value;
    },
  }
);

const REQUIRED_TABLES = ["customers", "conversations", "messages"];

async function checkDatabaseConnection() {
  try {
    await getPool().query("SELECT 1 AS ok");
    return { connected: true };
  } catch (error) {
    logger.error("Database connection check failed", {
      message: error.message,
    });
    return { connected: false };
  }
}

async function checkDatabaseSchema() {
  try {
    const result = d1Database()
      ? await getPool().query(
          `
            SELECT name AS table_name
            FROM sqlite_master
            WHERE type = 'table'
              AND name IN (${REQUIRED_TABLES.map((_, index) => `$${index + 1}`).join(", ")})
          `,
          REQUIRED_TABLES
        )
      : await getPool().query(
          `
            SELECT table_name
            FROM information_schema.tables
            WHERE table_schema = 'public'
              AND table_name = ANY($1::text[])
          `,
          [REQUIRED_TABLES]
        );

    const existing = new Set(result.rows.map((row) => row.table_name));
    const tables = {};

    for (const tableName of REQUIRED_TABLES) {
      tables[tableName] = existing.has(tableName);
    }

    return {
      ready: REQUIRED_TABLES.every((tableName) => tables[tableName]),
      tables,
    };
  } catch (error) {
    logger.error("Database schema check failed", {
      message: error.message,
    });
    return {
      ready: false,
      tables: {
        customers: false,
        conversations: false,
        messages: false,
      },
    };
  }
}

function isUniqueViolation(error) {
  const message = String(error && error.message ? error.message : "");
  return Boolean(
    error &&
      (error.code === "23505" || /UNIQUE constraint failed/i.test(message))
  );
}

module.exports = {
  pool: poolProxy,
  closePool,
  checkDatabaseConnection,
  checkDatabaseSchema,
  isUniqueViolation,
  resolvePoolSsl,
};
