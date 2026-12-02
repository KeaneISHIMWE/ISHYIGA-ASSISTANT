const { pool } = require("../../config/db");
const { logger } = require("../../utils/logger");
const { isExplicitClose } = require("./intent");
const { clusterPrompt, parseClusters, contentHash, redactPersonalData } = require("./faq");
const { applyConfidence, outcomePrompt } = require("./outcome");
const { requestFeedback } = require("./feedback");
const { buildReportFile, notifyReport, purgeExpired } = require("./reports");
const { activitiesFromGitHub } = require("./githubEvents");
const {
  analyticsReady,
  claimJobs,
  enqueueJob,
  finishJob,
  insertEvent,
  saveDeveloperActivity,
} = require("./store");
const { noteModelUsage } = require("./tokenUsage");

const CLOSE_MS = 24 * 60 * 60 * 1000;
let running = false;

async function completeJson(prompt, source = "analytics") {
  const { env } = require("../../config/env");
  if (!env.openaiApiKey) {
    throw new Error("OpenAI is not configured");
  }
  const OpenAI = require("openai");
  const client = new OpenAI({ apiKey: env.openaiApiKey });
  const response = await client.chat.completions.create({
    model: env.openaiModel,
    messages: [
      {
        role: "system",
        content:
          "Reply with JSON only. Do not include phone numbers, names, or account identifiers.",
      },
      { role: "user", content: prompt },
    ],
  });
  await noteModelUsage(source, response, { model: env.openaiModel });
  const text =
    response &&
    response.choices &&
    response.choices[0] &&
    response.choices[0].message &&
    response.choices[0].message.content
      ? response.choices[0].message.content
      : "";
  return JSON.parse(String(text).replace(/^```json\s*|```$/g, "").trim());
}

async function recordTurn(payload, query) {
  const at = payload.at || new Date().toISOString();
  let firstForCustomer = false;
  let conversationStarted = false;
  if (payload.direction === "inbound" && payload.messageRowId) {
    const firstCustomer = await query(
      `
        SELECT m.id
        FROM messages m
        JOIN conversations c ON c.id = m.conversation_id
        WHERE c.customer_id = $1 AND m.sender_type = 'customer'
        ORDER BY m.created_at ASC, m.id ASC
        LIMIT 1
      `,
      [payload.customerId]
    );
    const firstMessage = await query(
      `
        SELECT id FROM messages
        WHERE conversation_id = $1
        ORDER BY created_at ASC, id ASC
        LIMIT 1
      `,
      [payload.conversationId]
    );
    firstForCustomer = Boolean(
      firstCustomer.rows &&
        firstCustomer.rows[0] &&
        firstCustomer.rows[0].id === payload.messageRowId
    );
    conversationStarted = Boolean(
      firstMessage.rows &&
        firstMessage.rows[0] &&
        firstMessage.rows[0].id === payload.messageRowId
    );
  }
  if (payload.direction === "inbound" && payload.customerId && firstForCustomer) {
    await insertEvent(
      {
        eventType: "customer_first_interaction",
        customerId: payload.customerId,
        conversationId: payload.conversationId,
        description: "First recorded customer message",
        occurredAt: at,
        source: "whatsapp",
        idempotencyKey: `first:${payload.customerId}`,
      },
      query
    );
  }
  if (payload.direction === "inbound" && conversationStarted) {
    await insertEvent(
      {
        eventType: "conversation_started",
        customerId: payload.customerId,
        conversationId: payload.conversationId,
        description: "Conversation started",
        occurredAt: at,
        source: "whatsapp",
        idempotencyKey: `started:${payload.conversationId}`,
      },
      query
    );
  }
  if (payload.direction === "inbound" && payload.explicitClose && payload.conversationId) {
    await closeConversation(query, {
      id: payload.conversationId,
      customerId: payload.customerId,
      closedAt: at,
      reason: "explicit",
      lastCustomerAt: at,
      whatsappNumber: payload.whatsappNumber,
    });
  }
  if (payload.direction === "outbound" && payload.error) {
    await insertEvent(
      {
        eventType: "system_error",
        customerId: payload.customerId,
        conversationId: payload.conversationId,
        description: `OpenAI reply failed (${payload.error})`,
        occurredAt: at,
        source: "openai",
        idempotencyKey: `error:${payload.whatsappMessageId || payload.conversationId}:${payload.error}`,
      },
      query
    );
  }
}

async function closeConversation(query, row) {
  await query(
    `
      UPDATE conversations
      SET status = 'closed', close_reason = $2, closed_at = $3
      WHERE id = $1 AND status = 'open'
    `,
    [row.id, row.reason, row.closedAt]
  );
  await insertEvent(
    {
      eventType: "conversation_closed",
      customerId: row.customerId,
      conversationId: row.id,
      description: `Conversation closed (${row.reason})`,
      occurredAt: row.closedAt,
      source: "system",
      idempotencyKey: `closed:${row.id}`,
    },
    query
  );
  if (row.whatsappNumber) {
    await enqueueJob(
      {
        jobType: "request_feedback",
        payload: {
          conversationId: row.id,
          customerId: row.customerId,
          whatsappNumber: row.whatsappNumber,
          lastCustomerAt: row.lastCustomerAt,
        },
        idempotencyKey: `feedback-request:${row.id}`,
      },
      query
    );
  }
}

async function closeIdle(query) {
  const cutoff = new Date(Date.now() - CLOSE_MS).toISOString();
  const result = await query(
    `
      SELECT c.id, c.customer_id, cu.whatsapp_number,
             MAX(m.created_at) AS last_customer_at
      FROM conversations c
      JOIN customers cu ON cu.id = c.customer_id
      JOIN messages m ON m.conversation_id = c.id AND m.sender_type = 'customer'
      WHERE c.status = 'open'
      GROUP BY c.id, c.customer_id, cu.whatsapp_number
      HAVING MAX(m.created_at) <= $1
    `,
    [cutoff]
  );
  for (const row of result.rows || []) {
    const last = Date.parse(row.last_customer_at);
    const closedAt = new Date(last + CLOSE_MS).toISOString();
    await closeConversation(query, {
      id: row.id,
      customerId: row.customer_id,
      whatsappNumber: row.whatsapp_number,
      lastCustomerAt: row.last_customer_at,
      closedAt,
      reason: "inactivity",
    });
  }
}

async function classifyOutcome(payload, query, complete) {
  const messages = await query(
    `
      SELECT sender_type, message
      FROM messages
      WHERE conversation_id = $1
      ORDER BY created_at ASC
      LIMIT 40
    `,
    [payload.conversationId]
  );
  const lines = (messages.rows || []).map((row) => {
    const who = row.sender_type === "customer" ? "Customer" : "Assistant";
    return `${who}: ${redactPersonalData(row.message)}`;
  });
  const parsed = await complete(outcomePrompt(lines), "outcome");
  const decision = applyConfidence(parsed);
  if (!decision) {
    return;
  }
  const now = new Date().toISOString();
  await query(
    `
      UPDATE conversations
      SET outcome = $2, outcome_confidence = $3, outcome_recorded_at = $4
      WHERE id = $1 AND outcome IS NULL
    `,
    [payload.conversationId, decision.outcome, decision.confidence, now]
  );
  if (decision.outcome === "escalated") {
    await insertEvent(
      {
        eventType: "conversation_escalated",
        customerId: payload.customerId,
        conversationId: payload.conversationId,
        description: "Conversation classified as escalated",
        occurredAt: now,
        source: "openai",
        idempotencyKey: `escalated:${payload.conversationId}`,
      },
      query
    );
  }
}

async function clusterFaqs(query, complete) {
  const pending = await query(
    `
      SELECT m.id, m.message
      FROM messages m
      WHERE m.sender_type = 'customer'
        AND NOT EXISTS (SELECT 1 FROM faq_assignments a WHERE a.message_id = m.id)
      ORDER BY m.created_at ASC
      LIMIT 20
    `
  );
  const rows = pending.rows || [];
  if (!rows.length) {
    return;
  }
  const known = await query(
    `
      SELECT a.content_hash, a.group_id, g.label
      FROM faq_assignments a
      LEFT JOIN faq_groups g ON g.id = a.group_id
      WHERE a.group_id IS NOT NULL
    `
  );
  const byHash = new Map();
  const labels = new Set();
  for (const row of known.rows || []) {
    if (!byHash.has(row.content_hash)) {
      byHash.set(row.content_hash, row);
    }
    if (row.label) {
      labels.add(row.label);
    }
  }
  const needsModel = [];
  const now = new Date().toISOString();
  for (const row of rows) {
    const text = redactPersonalData(row.message);
    const hash = contentHash(row.message);
    const existing = byHash.get(hash);
    if (existing && existing.group_id) {
      await query(
        `
          INSERT INTO faq_assignments (
            message_id, content_hash, group_id, normalized_question, clustered_at
          ) VALUES ($1, $2, $3, $4, $5)
          ON CONFLICT (message_id) DO NOTHING
        `,
        [row.id, hash, existing.group_id, text, now]
      );
      continue;
    }
    needsModel.push({ id: row.id, hash, text });
  }
  if (!needsModel.length) {
    return;
  }
  const parsed = await complete(clusterPrompt([...labels], needsModel), "faq");
  const assignments = parseClusters(
    parsed,
    needsModel.map((item) => item.hash)
  );
  const byHashRow = new Map(needsModel.map((item) => [item.hash, item]));
  for (const assignment of assignments) {
    const item = byHashRow.get(assignment.hash);
    if (!item) {
      continue;
    }
    const found = await query(
      `SELECT id FROM faq_groups WHERE label = $1 ORDER BY created_at ASC LIMIT 1`,
      [assignment.label]
    );
    let groupId = found.rows && found.rows[0] && found.rows[0].id;
    if (!groupId) {
      const inserted = await query(
        `
          INSERT INTO faq_groups (label)
          VALUES ($1)
          RETURNING id
        `,
        [assignment.label]
      );
      groupId = inserted.rows && inserted.rows[0] && inserted.rows[0].id;
    }
    if (!groupId) {
      continue;
    }
    await query(
      `
        INSERT INTO faq_assignments (
          message_id, content_hash, group_id, normalized_question, clustered_at
        ) VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (message_id) DO NOTHING
      `,
      [item.id, item.hash, groupId, item.text, now]
    );
    byHash.set(item.hash, { content_hash: item.hash, group_id: groupId, label: assignment.label });
  }
}

async function applyGitHubDelivery(eventName, payload, query) {
  const activities = activitiesFromGitHub(eventName, payload);
  for (const activity of activities) {
    await saveDeveloperActivity(activity, query);
  }
  return activities.length;
}

async function runJob(job, query, complete) {
  const payload = typeof job.payload === "string" ? JSON.parse(job.payload || "{}") : job.payload || {};
  if (job.job_type === "record_turn") {
    await recordTurn(payload, query);
    return;
  }
  if (job.job_type === "request_feedback") {
    await requestFeedback(payload, query);
    return;
  }
  if (job.job_type === "classify_outcome") {
    await classifyOutcome(payload, query, complete);
    return;
  }
  if (job.job_type === "cluster_faqs") {
    await clusterFaqs(query, complete);
    return;
  }
  if (job.job_type === "generate_report") {
    const built = await buildReportFile(payload.reportId, query);
    if (payload.notify && built.phone) {
      await notifyReport(built.phone, built.link);
    }
    return;
  }
  if (job.job_type === "github_delivery") {
    await applyGitHubDelivery(payload.eventName, payload.body, query);
    return;
  }
  throw new Error(`Unknown analytics job ${job.job_type}`);
}

async function syncGitHub(query) {
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPO;
  if (!token || !repo) {
    return;
  }
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "User-Agent": "ishyiga-assistant",
  };
  const commitsResponse = await fetch(
    `https://api.github.com/repos/${repo}/commits?per_page=30`,
    { headers }
  );
  if (commitsResponse.ok) {
    const commits = await commitsResponse.json();
    for (const commit of Array.isArray(commits) ? commits : []) {
      const activity = activitiesFromGitHub("push", {
        repository: { full_name: repo },
        ref: "",
        commits: [
          {
            id: commit.sha,
            message: commit.commit && commit.commit.message,
            timestamp: commit.commit && commit.commit.author && commit.commit.author.date,
            author: { username: commit.author && commit.author.login },
            url: commit.html_url,
          },
        ],
      });
      for (const row of activity) {
        await saveDeveloperActivity(row, query);
      }
    }
  }
  const deployments = await fetch(
    `https://api.github.com/repos/${repo}/deployments?per_page=20`,
    { headers }
  );
  if (!deployments.ok) {
    return;
  }
  for (const deployment of await deployments.json()) {
    const statuses = await fetch(deployment.statuses_url, { headers });
    if (!statuses.ok) {
      continue;
    }
    for (const status of await statuses.json()) {
      const rows = activitiesFromGitHub("deployment_status", {
        repository: { full_name: repo },
        deployment,
        deployment_status: status,
      });
      for (const row of rows) {
        await saveDeveloperActivity(row, query);
      }
    }
  }
}

async function processDueJobs(options = {}) {
  const query = options.query || pool.query.bind(pool);
  const complete = options.complete || completeJson;
  if (!(await analyticsReady(query))) {
    return { processed: 0, skipped: "schema" };
  }
  if (running) {
    return { processed: 0, skipped: "busy" };
  }
  running = true;
  let processed = 0;
  try {
    await closeIdle(query).catch((error) => {
      logger.error("Conversation close failed", { message: error.message });
    });
    await syncGitHub(query).catch((error) => {
      logger.error("GitHub sync failed", { message: error.message });
    });
    await purgeExpired(query).catch((error) => {
      logger.error("Retention purge failed", { message: error.message });
    });
    const now = new Date().toISOString();
    await enqueueJob(
      {
        jobType: "cluster_faqs",
        payload: {},
        nextRunAt: now,
        idempotencyKey: `faq:${now.slice(0, 13)}`,
      },
      query
    ).catch((error) => {
      logger.error("FAQ job was not queued", { message: error.message });
    });
    const jobs = await claimJobs(query, now, 10);
    for (const job of jobs) {
      try {
        await runJob(job, query, complete);
        await finishJob(query, job, null);
      } catch (error) {
        await finishJob(query, job, error);
      }
      processed += 1;
    }
    return { processed };
  } finally {
    running = false;
  }
}

function queueTurn(payload) {
  const key = payload.idempotencyKey;
  return enqueueJob({
    jobType: "record_turn",
    payload,
    idempotencyKey: key,
  }).catch((error) => {
    logger.error("Analytics turn was not queued", { message: error.message });
  });
}

module.exports = {
  CLOSE_MS,
  isExplicitClose,
  processDueJobs,
  queueTurn,
  recordTurn,
  closeIdle,
  clusterFaqs,
  classifyOutcome,
  applyGitHubDelivery,
  runJob,
};
