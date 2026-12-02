const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("fs");
const path = require("path");

const repoRoot = path.join(__dirname, "..", "..");
const schemaPath = path.join(repoRoot, "cloudflare", "d1", "schema.sql");
const d1MigrationPath = path.join(
  repoRoot,
  "cloudflare",
  "d1",
  "migrations",
  "009_analytics.sql"
);
const pgMigrationPath = path.join(
  __dirname,
  "..",
  "src",
  "db",
  "migrations",
  "009_analytics.sql"
);
const probePath = path.join(__dirname, "probeAnalyticsSchema.py");

const NEW_TABLES = [
  "analytics_events",
  "analytics_jobs",
  "faq_groups",
  "faq_assignments",
  "developer_identities",
  "developer_activities",
  "customer_feedback",
  "whatsapp_templates",
  "whatsapp_template_deliveries",
  "generated_reports",
  "report_download_tokens",
  "report_request_audit",
];

const CONVERSATION_COLUMNS = [
  "closed_at",
  "close_reason",
  "outcome",
  "outcome_confidence",
  "outcome_recorded_at",
  "feedback_requested_at",
  "feedback_request_channel",
];

const INDEXES = [
  "messages_created_at_idx",
  "conversations_closed_at_idx",
  "conversations_outcome_idx",
  "analytics_events_occurred_idx",
  "analytics_events_type_occurred_idx",
  "analytics_events_customer_idx",
  "analytics_events_conversation_idx",
  "analytics_jobs_due_idx",
  "faq_assignments_hash_idx",
  "faq_assignments_group_idx",
  "developer_activities_occurred_idx",
  "developer_activities_login_idx",
  "customer_feedback_received_idx",
  "whatsapp_template_deliveries_status_idx",
  "generated_reports_created_idx",
  "report_download_tokens_report_idx",
  "report_request_audit_created_idx",
  "report_request_audit_sender_idx",
];

const EVENT_TYPES = [
  "customer_first_interaction",
  "customer_message_received",
  "ai_response_sent",
  "conversation_started",
  "conversation_closed",
  "conversation_escalated",
  "customer_feedback_received",
  "developer_commit",
  "feature_implemented",
  "feature_deployed",
  "system_updated",
  "system_error",
  "report_generated",
];

function findPython() {
  const candidates =
    process.platform === "win32" ? ["python", "py", "python3"] : ["python3", "python"];
  for (const command of candidates) {
    const result = spawnSync(command, ["-c", "import sqlite3"], { encoding: "utf8" });
    if (result.status === 0) {
      return command;
    }
  }
  return null;
}

function applySql(python, mode, sqlPath) {
  const result = spawnSync(python, [probePath, mode, sqlPath], {
    encoding: "utf8",
  });
  assert.equal(
    result.status,
    0,
    result.stderr || result.stdout || `${mode} probe failed`
  );
  return JSON.parse(result.stdout);
}

function eventTypes(sql) {
  const match = sql.match(/event_type TEXT NOT NULL CHECK \(event_type IN \(([\s\S]*?)\)\)/);
  assert.ok(match, "event type check missing");
  return [...match[1].matchAll(/'([^']+)'/g)].map((item) => item[1]);
}

describe("analytics schema", () => {
  const python = findPython();
  const postgres = fs.readFileSync(pgMigrationPath, "utf8");
  const d1Migration = fs.readFileSync(d1MigrationPath, "utf8");

  it("applies the D1 upgrade and the fresh schema with the same analytics shape", () => {
    assert.ok(python, "Python with sqlite3 is required to execute the D1 migration");
    const upgraded = applySql(python, "migrate", d1MigrationPath);
    const fresh = applySql(python, "snapshot", schemaPath);

    for (const probe of [upgraded, fresh]) {
      assert.deepEqual(probe.failures, []);
      assert.equal(probe.tables.includes("authorized_numbers"), false);
      for (const column of CONVERSATION_COLUMNS) {
        assert.ok(probe.columns.conversations.includes(column), column);
      }
      for (const index of INDEXES) {
        assert.ok(probe.indexes.includes(index), index);
      }
      assert.equal(probe.descriptionDefault, null);
      assert.deepEqual(probe.template, [
        ["ishyiga_conversation_satisfaction", "en", "UTILITY", "1526919182610643", "PENDING"],
      ]);
    }

    for (const table of NEW_TABLES) {
      assert.deepEqual(upgraded.columns[table], fresh.columns[table], table);
    }
  });

  it("keeps the Postgres migration aligned and non-destructive", () => {
    assert.equal(postgres.includes("DROP TABLE"), false);
    assert.equal(postgres.includes("DELETE FROM"), false);
    assert.match(postgres, /ADD COLUMN IF NOT EXISTS whatsapp_digits TEXT/);
    assert.match(postgres, /activity_kind = 'deploy' AND status = 'deployed'/);
    assert.match(postgres, /activity_kind = 'commit' AND status = 'in_progress'/);
    assert.match(postgres, /1526919182610643/);
    assert.match(postgres, /ON CONFLICT \(name, language\) DO NOTHING/);
    for (const table of NEW_TABLES) {
      assert.match(postgres, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}\\b`));
    }
    for (const index of INDEXES) {
      assert.match(postgres, new RegExp(index));
    }
    assert.deepEqual(eventTypes(postgres), EVENT_TYPES);
    assert.deepEqual(eventTypes(d1Migration), EVENT_TYPES);
  });

  it("stores OpenAI token usage in the fresh schema and the upgrade", () => {
    const schema = fs.readFileSync(schemaPath, "utf8");
    const d1Usage = fs.readFileSync(
      path.join(repoRoot, "cloudflare", "d1", "migrations", "010_openai_token_usage.sql"),
      "utf8"
    );
    const pgUsage = fs.readFileSync(
      path.join(__dirname, "..", "src", "db", "migrations", "010_openai_token_usage.sql"),
      "utf8"
    );
    for (const sql of [schema, d1Usage, pgUsage]) {
      assert.match(sql, /CREATE TABLE IF NOT EXISTS openai_token_usage/);
      assert.match(sql, /openai_token_usage_occurred_idx/);
      assert.match(sql, /'reply'/);
      assert.match(sql, /'embedding'/);
    }
    assert.equal(pgUsage.includes("DROP TABLE"), false);
    assert.equal(pgUsage.includes("DELETE FROM"), false);
  });
});
