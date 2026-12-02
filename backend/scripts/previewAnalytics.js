const fs = require("fs");
const path = require("path");
const { DatabaseSync } = require("node:sqlite");

process.env.CLOUDFLARE_WORKER = "1";
process.env.ANALYTICS_PREVIEW = "1";
process.env.ANALYTICS_DIALECT = "sqlite";
process.env.DATABASE_URL = process.env.DATABASE_URL || "postgres://preview.invalid/preview";
process.env.WHATSAPP_VERIFY_TOKEN = "preview";
process.env.OPENAI_API_KEY = "";
process.env.GITHUB_TOKEN = "";
process.env.GITHUB_REPO = "";
process.env.PUBLIC_BASE_URL = "";
process.env.PORT = "4017";

const root = path.join(__dirname, "..", "..");
const source = path.join(root, "backend", "var", "analytics-fixture.sqlite");
const databasePath = path.join(root, "backend", "var", "analytics-preview.sqlite");
const reportDir = path.join(root, "backend", "var", "preview-reports");

if (!fs.existsSync(source)) {
  console.error("Missing fixture. Run node backend/scripts/proveAnalyticsReport.js first.");
  process.exit(1);
}

fs.mkdirSync(reportDir, { recursive: true });
fs.copyFileSync(source, databasePath);
process.env.REPORT_STORAGE_DIR = reportDir;

function createAdapter(db) {
  return {
    prepare(sql) {
      const statement = db.prepare(sql);
      const run = (params) => {
        const info = params.length ? statement.run(...params) : statement.run();
        return { meta: { changes: info.changes || 0 } };
      };
      const all = (params) => {
        const rows = params.length ? statement.all(...params) : statement.all();
        return { results: rows };
      };
      return {
        bind(...params) {
          return {
            all: async () => all(params),
            run: async () => run(params),
          };
        },
        all: async () => all([]),
        run: async () => run([]),
      };
    },
  };
}

const db = new DatabaseSync(databasePath);
db.exec("PRAGMA foreign_keys = ON");
globalThis.__ISHYIGA_D1 = createAdapter(db);

const { app } = require("../src/app");
const port = Number(process.env.PORT || 4017);
app.listen(port, "127.0.0.1", () => {
  console.log(`analytics preview http://127.0.0.1:${port}`);
});
