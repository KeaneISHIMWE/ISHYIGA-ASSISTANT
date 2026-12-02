const { pool, isUniqueViolation } = require("../../config/db");
const { retryDelayMs } = require("./schedule");
const { logger } = require("../../utils/logger");

let readyCache = null;

function isMissingSchema(error) {
  const message = String(error && error.message ? error.message : "");
  return /no such (table|column)|does not exist/i.test(message);
}

async function analyticsReady(query = pool.query.bind(pool)) {
  if (readyCache === true) {
    return true;
  }
  try {
    await query("SELECT id FROM analytics_events LIMIT 1");
    await query("SELECT closed_at FROM conversations LIMIT 1");
    readyCache = true;
    return true;
  } catch (error) {
    if (isMissingSchema(error)) {
      readyCache = false;
      return false;
    }
    throw error;
  }
}

function resetAnalyticsReady() {
  readyCache = null;
}

async function insertEvent(row, query = pool.query.bind(pool)) {
  await query(
    `
      INSERT INTO analytics_events (
        event_type, customer_id, conversation_id, description, metadata,
        occurred_at, source, idempotency_key
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      ON CONFLICT (idempotency_key) DO NOTHING
    `,
    [
      row.eventType,
      row.customerId || null,
      row.conversationId || null,
      row.description,
      JSON.stringify(row.metadata || {}),
      row.occurredAt,
      row.source,
      row.idempotencyKey,
    ]
  );
}

async function enqueueJob(row, query = pool.query.bind(pool)) {
  await query(
    `
      INSERT INTO analytics_jobs (
        job_type, payload, next_run_at, idempotency_key
      ) VALUES ($1, $2, $3, $4)
      ON CONFLICT (idempotency_key) DO NOTHING
    `,
    [
      row.jobType,
      JSON.stringify(row.payload || {}),
      row.nextRunAt || new Date().toISOString(),
      row.idempotencyKey,
    ]
  );
}

async function claimJobs(query, now, limit = 5) {
  const result = await query(
    `
      SELECT id, job_type, payload, attempts, max_attempts
      FROM analytics_jobs
      WHERE status = 'pending' AND next_run_at <= $1
      ORDER BY next_run_at ASC, id ASC
      LIMIT $2
    `,
    [now, limit]
  );
  const jobs = [];
  for (const row of result.rows || []) {
    const claimed = await query(
      `
        UPDATE analytics_jobs
        SET status = 'running', updated_at = $2
        WHERE id = $1 AND status = 'pending'
        RETURNING id
      `,
      [row.id, now]
    );
    if ((claimed.rows && claimed.rows.length) || (claimed.rowCount || 0) > 0) {
      jobs.push(row);
    }
  }
  return jobs;
}

async function finishJob(query, job, error) {
  const now = new Date();
  if (!error) {
    await query(
      `
        UPDATE analytics_jobs
        SET status = 'succeeded', last_error = NULL, updated_at = $2
        WHERE id = $1
      `,
      [job.id, now.toISOString()]
    );
    return;
  }
  const attempts = Number(job.attempts || 0) + 1;
  const maxAttempts = Number(job.max_attempts || 5);
  const failed = attempts >= maxAttempts;
  const next = new Date(now.getTime() + retryDelayMs(attempts)).toISOString();
  await query(
    `
      UPDATE analytics_jobs
      SET status = $2, attempts = $3, next_run_at = $4, last_error = $5, updated_at = $6
      WHERE id = $1
    `,
    [
      job.id,
      failed ? "failed" : "pending",
      attempts,
      failed ? now.toISOString() : next,
      String(error.message || error).slice(0, 500),
      now.toISOString(),
    ]
  );
  logger.error("Analytics job failed", {
    jobType: job.job_type,
    attempts,
    failed,
  });
}

async function saveDeveloperActivity(row, query = pool.query.bind(pool)) {
  await query(
    `
      INSERT INTO developer_identities (git_login)
      VALUES ($1)
      ON CONFLICT (git_login) DO NOTHING
    `,
    [row.gitLogin]
  );
  await query(
    `
      INSERT INTO developer_activities (
        git_login, activity_kind, status, repo, sha, pr_number, branch,
        title, url, occurred_at, idempotency_key
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
      ON CONFLICT (idempotency_key) DO NOTHING
    `,
    [
      row.gitLogin,
      row.activityKind,
      row.status,
      row.repo,
      row.sha,
      row.prNumber,
      row.branch,
      row.title,
      row.url,
      row.occurredAt,
      row.idempotencyKey,
    ]
  );
  if (row.eventType && row.eventDescription) {
    await insertEvent(
      {
        eventType: row.eventType,
        description: row.eventDescription,
        occurredAt: row.occurredAt,
        source: "github",
        idempotencyKey: `event:${row.idempotencyKey}`,
      },
      query
    );
  }
}

async function saveRating(row, query = pool.query.bind(pool)) {
  try {
    await query(
      `
        INSERT INTO customer_feedback (
          conversation_id, customer_id, rating, source, whatsapp_message_id, received_at
        ) VALUES ($1, $2, $3, $4, $5, $6)
      `,
      [
        row.conversationId,
        row.customerId,
        row.rating,
        row.source,
        row.whatsappMessageId,
        row.receivedAt,
      ]
    );
  } catch (error) {
    if (isUniqueViolation(error)) {
      return { duplicate: true };
    }
    throw error;
  }
  await insertEvent(
    {
      eventType: "customer_feedback_received",
      customerId: row.customerId,
      conversationId: row.conversationId,
      description: `Rating ${row.rating} recorded`,
      occurredAt: row.receivedAt,
      source: "whatsapp",
      idempotencyKey: `feedback:${row.whatsappMessageId}`,
    },
    query
  );
  return { duplicate: false };
}

module.exports = {
  isMissingSchema,
  analyticsReady,
  resetAnalyticsReady,
  insertEvent,
  enqueueJob,
  claimJobs,
  finishJob,
  saveDeveloperActivity,
  saveRating,
};
