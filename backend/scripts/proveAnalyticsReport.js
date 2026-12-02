const fs = require("fs");
const path = require("path");
const { DatabaseSync } = require("node:sqlite");
const { translateSql } = require("../src/config/sqlDialect");
const { loadReport, reportTokens } = require("../src/services/analytics/queries");
const { buildTemplatePptx, fillPptxTemplate, pptxText } = require("../src/services/analytics/pptx");

process.env.ANALYTICS_DIALECT = "sqlite";

const root = path.join(__dirname, "..", "..");
const schemaPath = path.join(root, "cloudflare", "d1", "schema.sql");
const dbPath = path.join(root, "backend", "var", "analytics-fixture.sqlite");
const templateFile = path.join(root, "backend", "templates", "analytics-report.pptx");

function query(db, sql, params = []) {
  const translated = translateSql(sql, params);
  const statement = db.prepare(translated.sql);
  const rows =
    translated.params.length > 0
      ? statement.all(...translated.params)
      : statement.all();
  return { rows };
}

function seed(db) {
  const people = [
    ["cus-a", "250788880066"],
    ["cus-b", "250781111111"],
    ["cus-c", "250782222222"],
  ];
  for (const [id, number] of people) {
    db.prepare(
      "INSERT INTO customers (id, whatsapp_number, whatsapp_digits, created_at) VALUES (?, ?, ?, ?)"
    ).run(id, number, number, "2026-10-25T08:00:00.000Z");
  }
  const conversations = [
    ["con-a1", "cus-a", "2026-10-25T08:00:00.000Z", null],
    ["con-a2", "cus-a", "2026-11-20T08:00:00.000Z", null],
    ["con-a3", "cus-a", "2026-11-22T08:00:00.000Z", "2026-11-22T08:10:00.000Z"],
    ["con-b", "cus-b", "2026-11-23T08:00:00.000Z", null],
    ["con-c", "cus-c", "2026-11-10T08:00:00.000Z", null],
  ];
  for (const [id, customerId, createdAt, requestedAt] of conversations) {
    db.prepare(
      `INSERT INTO conversations (
         id, customer_id, status, created_at, last_activity_at, feedback_requested_at
       ) VALUES (?, ?, 'closed', ?, ?, ?)`
    ).run(id, customerId, createdAt, createdAt, requestedAt);
  }
  const messages = [
    ["m1", "con-a1", "customer", "How do I print an invoice?", "2026-10-25T08:00:00.000Z"],
    ["m2", "con-a1", "assistant", "Open Sales, then Print.", "2026-10-25T08:05:00.000Z"],
    ["m3", "con-a1", "customer", "The printer is still offline", "2026-11-01T08:00:00.000Z"],
    ["m4", "con-a2", "customer", "Can you check stock?", "2026-11-20T08:00:00.000Z"],
    ["m5", "con-a3", "customer", "Thanks", "2026-11-22T08:00:00.000Z"],
    ["m6", "con-b", "customer", "Invoice failed", "2026-11-23T08:00:00.000Z"],
    ["m7", "con-b", "customer", "It failed again", "2026-11-23T09:00:00.000Z"],
    ["m8", "con-b", "assistant", "Send the error text.", "2026-11-23T09:05:00.000Z"],
    ["m9", "con-c", "customer", "How do I print a delivery note?", "2026-11-10T08:00:00.000Z"],
  ];
  for (const [id, conversationId, sender, message, createdAt] of messages) {
    db.prepare(
      `INSERT INTO messages (id, conversation_id, sender_type, message, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(id, conversationId, sender, message, createdAt);
  }
  const ratings = [
    ["f1", "con-a1", "cus-a", 5, "2026-10-25T10:00:00.000Z"],
    ["f2", "con-a2", "cus-a", 4, "2026-11-20T10:00:00.000Z"],
    ["f3", "con-b", "cus-b", 3, "2026-11-23T12:00:00.000Z"],
    ["f4", "con-c", "cus-c", 2, "2026-11-10T10:00:00.000Z"],
  ];
  for (const [id, conversationId, customerId, rating, receivedAt] of ratings) {
    db.prepare(
      `INSERT INTO customer_feedback (
         id, conversation_id, customer_id, rating, source, whatsapp_message_id, received_at
       ) VALUES (?, ?, ?, ?, 'session', ?, ?)`
    ).run(id, conversationId, customerId, rating, `wamid.${id}`, receivedAt);
  }
  db.prepare(
    `INSERT INTO faq_groups (id, label) VALUES ('g-print', 'Printing'), ('g-stock', 'Stock')`
  ).run();
  db.prepare(
    `INSERT INTO faq_assignments (
       id, message_id, content_hash, group_id, normalized_question, clustered_at
     ) VALUES
     ('a1', 'm1', 'h1', 'g-print', 'How do I print an invoice?', '2026-10-25T08:10:00.000Z'),
     ('a2', 'm9', 'h2', 'g-print', 'How do I print a delivery note?', '2026-11-10T08:10:00.000Z'),
     ('a3', 'm4', 'h3', 'g-stock', 'Can you check stock?', '2026-11-20T08:10:00.000Z')`
  ).run();
  db.prepare(
    `INSERT INTO developer_activities (
       id, git_login, activity_kind, status, repo, title, occurred_at, idempotency_key
     ) VALUES
     ('d1', 'keane', 'commit', 'in_progress', 'KeaneISHIMWE/ISHYIGA-ASSISTANT', 'Add analytics tables', '2026-11-02T08:00:00.000Z', 'gh-commit'),
     ('d2', 'keane', 'merge', 'merged', 'KeaneISHIMWE/ISHYIGA-ASSISTANT', 'Merge analytics', '2026-11-18T08:00:00.000Z', 'gh-merge'),
     ('d3', 'keane', 'deploy', 'deployed', 'KeaneISHIMWE/ISHYIGA-ASSISTANT', 'Deployed to production', '2026-11-19T08:00:00.000Z', 'gh-deploy')`
  ).run();
  db.prepare(
    `INSERT INTO openai_token_usage (
       id, occurred_at, source, model, input_tokens, output_tokens, total_tokens,
       cached_tokens, requests, idempotency_key
     ) VALUES
     ('t1', '2026-11-20T08:00:00.000Z', 'reply', 'gpt-5.6-sol', 1000, 200, 1200, 50, 1, 'usage-1'),
     ('t2', '2026-11-23T08:00:00.000Z', 'embedding', 'text-embedding-3-small', 300, 0, 300, 0, 1, 'usage-2'),
     ('t3', '2026-01-01T08:00:00.000Z', 'reply', 'gpt-5.6-sol', 9999, 1, 10000, 0, 1, 'usage-old')`
  ).run();
  db.prepare(
    `INSERT INTO analytics_events (
       id, event_type, description, occurred_at, source, idempotency_key
     ) VALUES (
       'e1', 'system_error', 'OpenAI reply failed (timeout)', '2026-11-12T08:00:00.000Z', 'openai', 'err-1'
     )`
  ).run();
}

function directCounts(db, start, end) {
  const one = (sql, params) => query(db, sql, params).rows[0];
  const messages = one(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN sender_type = 'customer' THEN 1 ELSE 0 END) AS inbound
     FROM messages WHERE created_at >= $1 AND created_at < $2`,
    [start, end]
  );
  const customers = one(
    `SELECT COUNT(DISTINCT c.customer_id) AS unique_customers
     FROM messages m JOIN conversations c ON c.id = m.conversation_id
     WHERE m.created_at >= $1 AND m.created_at < $2`,
    [start, end]
  );
  const returning = one(
    `SELECT COUNT(*) AS returning_customers FROM (
       SELECT c.customer_id FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       WHERE m.created_at >= $1 AND m.created_at < $2
       GROUP BY c.customer_id
       HAVING (SELECT COUNT(*) FROM conversations older
               WHERE older.customer_id = c.customer_id AND older.created_at < $2) > 1
     ) t`,
    [start, end]
  );
  const ratings = one(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN rating >= 4 THEN 1 ELSE 0 END) AS positive
     FROM customer_feedback WHERE received_at >= $1 AND received_at < $2`,
    [start, end]
  );
  const unanswered = one(
    `SELECT COUNT(*) AS unanswered FROM conversations c
     WHERE c.feedback_requested_at IS NOT NULL
       AND c.feedback_requested_at >= $1 AND c.feedback_requested_at < $2
       AND NOT EXISTS (SELECT 1 FROM customer_feedback f WHERE f.conversation_id = c.id)`,
    [start, end]
  );
  const day = one(
    `SELECT date(datetime(replace(substr(created_at, 1, 19), 'T', ' '), '+2 hours')) AS day,
            COUNT(*) AS messages
     FROM messages WHERE created_at >= $1 AND created_at < $2
     GROUP BY day ORDER BY messages DESC LIMIT 1`,
    [start, end]
  );
  const deployed = one(
    `SELECT COUNT(*) AS deployed FROM developer_activities
     WHERE status = 'deployed' AND occurred_at >= $1 AND occurred_at < $2`,
    [start, end]
  );
  const commits = one(
    `SELECT COUNT(*) AS commits FROM developer_activities
     WHERE activity_kind = 'commit' AND status = 'deployed'`,
    []
  );
  const tokens = one(
    `SELECT COALESCE(SUM(total_tokens), 0) AS total_tokens,
            COALESCE(SUM(input_tokens), 0) AS input_tokens,
            COALESCE(SUM(output_tokens), 0) AS output_tokens,
            COALESCE(SUM(requests), 0) AS requests
     FROM openai_token_usage
     WHERE occurred_at >= $1 AND occurred_at < $2`,
    [start, end]
  );
  return {
    messages: Number(messages.total),
    inbound: Number(messages.inbound),
    uniqueCustomers: Number(customers.unique_customers),
    returning: Number(returning.returning_customers),
    ratings: Number(ratings.total),
    positive: Number(ratings.positive),
    unanswered: Number(unanswered.unanswered),
    busiestDay: `${day.day} (${day.messages})`,
    deployed: Number(deployed.deployed),
    commitsMarkedDeployed: Number(commits.commits),
    tokens: Number(tokens.total_tokens),
    tokenInput: Number(tokens.input_tokens),
    tokenOutput: Number(tokens.output_tokens),
    tokenRequests: Number(tokens.requests),
  };
}

async function main() {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  fs.mkdirSync(path.dirname(templateFile), { recursive: true });
  fs.writeFileSync(templateFile, buildTemplatePptx());
  if (fs.existsSync(dbPath)) {
    fs.unlinkSync(dbPath);
  }
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(fs.readFileSync(schemaPath, "utf8"));
  seed(db);

  const bounds = {
    startDate: "2026-10-25",
    endDate: "2026-11-23",
    startUtc: "2026-10-24T22:00:00.000Z",
    endUtc: "2026-11-23T22:00:00.000Z",
  };
  const sql = directCounts(db, bounds.startUtc, bounds.endUtc);
  const report = await loadReport((text, params) => query(db, text, params), bounds, {
    limit: 20,
    offset: 0,
  });
  const tokens = reportTokens(report, "2026-11-24T08:00:00.000Z");
  const pptx = pptxText(fillPptxTemplate(fs.readFileSync(templateFile), tokens));
  const failures = [];
  const expect = (name, actual, expected) => {
    if (actual !== expected) {
      failures.push(`${name}: report ${actual} vs sql ${expected}`);
    }
  };
  expect("messages", report.messages.total, sql.messages);
  expect("customers", report.customers.unique, sql.uniqueCustomers);
  expect("returning", report.customers.returning, sql.returning);
  expect("ratings", report.satisfaction.total, sql.ratings);
  expect("positive", report.satisfaction.positive, sql.positive);
  expect("unanswered", report.satisfaction.unanswered, sql.unanswered);
  expect("busiest day", report.activity.busiestDay, sql.busiestDay);
  expect("percent", report.satisfaction.percent, 50);
  expect("deployed commits", sql.commitsMarkedDeployed, 0);
  expect("deploys", sql.deployed, 1);
  expect("tokens", report.tokens.recorded.totalTokens, sql.tokens);
  expect("token input", report.tokens.recorded.inputTokens, sql.tokenInput);
  expect("token output", report.tokens.recorded.outputTokens, sql.tokenOutput);
  expect("token calls", report.tokens.recorded.requests, sql.tokenRequests);
  for (const value of [
    String(sql.messages),
    String(sql.uniqueCustomers),
    String(sql.returning),
    sql.busiestDay,
    "50",
    "+250 78•••0066",
    String(sql.tokens),
    "Customer replies",
    "Guide embeddings",
  ]) {
    if (!pptx.includes(value)) {
      failures.push(`pptx missing ${value}`);
    }
  }

  const empty = await loadReport((text, params) => query(db, text, params), {
    startDate: "2020-01-01",
    endDate: "2020-01-02",
    startUtc: "2019-12-31T22:00:00.000Z",
    endUtc: "2020-01-02T22:00:00.000Z",
  }, { limit: 20, offset: 0 });
  const emptyTokens = reportTokens(empty, "2026-11-24T08:00:00.000Z");
  const emptyPptx = pptxText(fillPptxTemplate(fs.readFileSync(templateFile), emptyTokens));
  if (empty.customers.unique !== 0) failures.push("empty customers should be 0");
  if (empty.satisfaction.percent !== "Not recorded") failures.push("empty satisfaction");
  if (empty.activity.busiestDay !== "Not recorded") failures.push("empty busiest day");
  if (!emptyPptx.includes("Not recorded")) failures.push("empty pptx missing Not recorded");
  if (empty.tokens.recorded.totalTokens !== 0) failures.push("empty tokens should be 0");
  if (!emptyPptx.includes("Total tokens 0")) failures.push("empty pptx missing zero tokens");
  if (pptx.includes("{{TOKENS_TOTAL}}")) failures.push("token placeholder left in pptx");

  const summary = {
    database: dbPath,
    range: `${bounds.startDate} to ${bounds.endDate}`,
    sql,
    report: {
      messages: report.messages.total,
      customers: report.customers.unique,
      returning: report.customers.returning,
      satisfaction: report.satisfaction.percent,
      busiestDay: report.activity.busiestDay,
      unanswered: report.satisfaction.unanswered,
    },
    failures,
  };
  console.log(JSON.stringify(summary, null, 2));
  if (failures.length) {
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
