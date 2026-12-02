const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { pool } = require("../../config/db");
const { logger } = require("../../utils/logger");
const { toCanonicalWhatsappDigits } = require("../contactRules");
const { sendTextMessage } = require("../whatsappService");
const { isAuthorizedNumber } = require("./access");
const { interpretReportRequest } = require("./intent");
const { loadReport, reportTokens } = require("./queries");
const { fetchOpenAIAccountUsage } = require("./openaiUsage");
const { isMissingUsageTable } = require("./tokenUsage");
const { buildTemplatePptx, fillPptxTemplate } = require("./pptx");
const { enqueueJob, insertEvent } = require("./store");

function reportDir() {
  return process.env.REPORT_STORAGE_DIR
    ? path.resolve(process.env.REPORT_STORAGE_DIR)
    : path.join(__dirname, "../../../var/reports");
}

function templatePath() {
  return process.env.REPORT_TEMPLATE_PATH
    ? path.resolve(process.env.REPORT_TEMPLATE_PATH)
    : path.join(__dirname, "../../../templates/analytics-report.pptx");
}

function linkTtlMs() {
  const hours = Number(process.env.REPORT_LINK_TTL_HOURS || "24");
  return (Number.isFinite(hours) && hours > 0 ? hours : 24) * 60 * 60 * 1000;
}

function rateLimit() {
  const value = Number(process.env.REPORT_RATE_LIMIT_PER_HOUR || "5");
  return Number.isInteger(value) && value > 0 ? value : 5;
}

function tokenHash(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

async function audit(row, query) {
  await query(
    `
      INSERT INTO report_request_audit (
        sender_digits, authorized, request_text, report_type,
        period_start_date, period_end_date, decision, report_id
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
    `,
    [
      row.senderDigits,
      row.authorized ? 1 : 0,
      row.requestText || null,
      row.reportType || null,
      row.startDate || null,
      row.endDate || null,
      row.decision,
      row.reportId || null,
    ]
  );
}

async function createReportRecord(row, query = pool.query.bind(pool)) {
  const id = crypto.randomBytes(16).toString("hex");
  await query(
    `
      INSERT INTO generated_reports (
        id, report_type, period_start_date, period_end_date,
        range_start_at, range_end_at, status, requested_by_digits, expires_at
      ) VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7, $8)
    `,
    [
      id,
      row.reportType,
      row.bounds.startDate,
      row.bounds.endDate,
      row.bounds.startUtc,
      row.bounds.endUtc,
      row.requestedBy || null,
      new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString(),
    ]
  );
  await enqueueJob(
    {
      jobType: "generate_report",
      payload: {
        reportId: id,
        notify: Boolean(row.notify),
        phone: row.requestedBy || null,
      },
      idempotencyKey: `report:${id}`,
    },
    query
  );
  return { id };
}

async function withinRateLimit(sender, query) {
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const result = await query(
    `
      SELECT COUNT(*) AS requests
      FROM report_request_audit
      WHERE sender_digits = $1 AND decision = 'accepted' AND created_at >= $2
    `,
    [sender, since]
  );
  const count = Number(result.rows && result.rows[0] && result.rows[0].requests) || 0;
  return count < rateLimit();
}

async function handleWhatsAppReport(event, query = pool.query.bind(pool), send = sendTextMessage) {
  const interpreted = interpretReportRequest(event.message, new Date());
  if (!interpreted.looksLikeReport) {
    return { handled: false };
  }
  const sender = toCanonicalWhatsappDigits(event.customerNumber);
  const authorized = isAuthorizedNumber(sender);
  if (!authorized) {
    await audit(
      {
        senderDigits: sender || "Not recorded",
        authorized: false,
        requestText: event.message,
        decision: "rejected_unauthorized",
      },
      query
    );
    const reply = "You are not authorized to request a report.";
    await send({ to: event.customerNumber, body: reply });
    return { handled: true, decision: "rejected_unauthorized", reply };
  }
  if (interpreted.needsClarification) {
    await audit(
      {
        senderDigits: sender,
        authorized: true,
        requestText: event.message,
        decision: "rejected_ambiguous",
      },
      query
    );
    await send({ to: event.customerNumber, body: interpreted.clarification });
    return { handled: true, decision: "rejected_ambiguous", reply: interpreted.clarification };
  }
  if (!(await withinRateLimit(sender, query))) {
    await audit(
      {
        senderDigits: sender,
        authorized: true,
        requestText: event.message,
        reportType: interpreted.type,
        startDate: interpreted.bounds.startDate,
        endDate: interpreted.bounds.endDate,
        decision: "rejected_rate_limited",
      },
      query
    );
    const reply = "A report was already requested recently. Please wait before asking again.";
    await send({ to: event.customerNumber, body: reply });
    return { handled: true, decision: "rejected_rate_limited", reply };
  }
  const created = await createReportRecord(
    {
      reportType: interpreted.type,
      bounds: interpreted.bounds,
      requestedBy: sender,
      notify: true,
    },
    query
  );
  await audit(
    {
      senderDigits: sender,
      authorized: true,
      requestText: event.message,
      reportType: interpreted.type,
      startDate: interpreted.bounds.startDate,
      endDate: interpreted.bounds.endDate,
      decision: "accepted",
      reportId: created.id,
    },
    query
  );
  const reply = "Generating your report…";
  await send({ to: event.customerNumber, body: reply });
  return { handled: true, decision: "accepted", reportId: created.id, reply };
}

function readTemplate() {
  const file = templatePath();
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, buildTemplatePptx());
  }
  return fs.readFileSync(file);
}

async function buildReportFile(reportId, query = pool.query.bind(pool)) {
  const found = await query(
    `
      SELECT id, report_type, period_start_date, period_end_date,
             range_start_at, range_end_at, requested_by_digits
      FROM generated_reports
      WHERE id = $1
    `,
    [reportId]
  );
  const row = found.rows && found.rows[0];
  if (!row) {
    throw new Error("Report was not recorded");
  }
  const bounds = {
    startDate: row.period_start_date,
    endDate: row.period_end_date,
    startUtc: row.range_start_at,
    endUtc: row.range_end_at,
  };
  const data = await loadReport(query, bounds, { limit: 20, offset: 0 });
  data.tokens.account = await fetchOpenAIAccountUsage(bounds);
  const generatedAt = new Date().toISOString();
  const pptx = fillPptxTemplate(readTemplate(), reportTokens(data, generatedAt));
  const directory = reportDir();
  fs.mkdirSync(directory, { recursive: true });
  const storageKey = path.join(directory, `${reportId}.pptx`);
  fs.writeFileSync(storageKey, pptx);
  const token = crypto.randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + linkTtlMs()).toISOString();
  await query(
    `
      INSERT INTO report_download_tokens (report_id, token_hash, expires_at)
      VALUES ($1, $2, $3)
    `,
    [reportId, tokenHash(token), expires]
  );
  await query(
    `
      UPDATE generated_reports
      SET status = 'ready', storage_key = $2, error = NULL, updated_at = $3
      WHERE id = $1
    `,
    [reportId, storageKey, generatedAt]
  );
  await insertEvent(
    {
      eventType: "report_generated",
      description: `Report ${row.report_type} for ${row.period_start_date} to ${row.period_end_date}`,
      occurredAt: generatedAt,
      source: "report",
      idempotencyKey: `report-generated:${reportId}`,
    },
    query
  );
  const base = process.env.PUBLIC_BASE_URL ? process.env.PUBLIC_BASE_URL.replace(/\/$/, "") : "";
  const link = base
    ? `${base}/api/reports/${reportId}/download?token=${encodeURIComponent(token)}`
    : null;
  return { link, token, storageKey, phone: row.requested_by_digits };
}

function fileInsideReportDir(storageKey) {
  if (!storageKey) {
    return null;
  }
  const directory = path.resolve(reportDir());
  const file = path.resolve(storageKey);
  const relative = path.relative(directory, file);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    return null;
  }
  return file;
}

async function purgeExpired(query = pool.query.bind(pool)) {
  const now = new Date().toISOString();
  const expired = await query(
    `
      SELECT id, storage_key
      FROM generated_reports
      WHERE expires_at IS NOT NULL AND expires_at < $1
    `,
    [now]
  );
  for (const row of expired.rows || []) {
    const file = fileInsideReportDir(row.storage_key);
    if (file && fs.existsSync(file)) {
      fs.unlinkSync(file);
    }
  }
  await query(`DELETE FROM report_download_tokens WHERE expires_at < $1`, [now]);
  await query(
    `DELETE FROM generated_reports WHERE expires_at IS NOT NULL AND expires_at < $1`,
    [now]
  );

  const days = Number(process.env.ANALYTICS_RETENTION_DAYS || "730");
  if (!Number.isFinite(days) || days < 1) {
    return { reports: (expired.rows || []).length };
  }
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  await query(`DELETE FROM analytics_events WHERE occurred_at < $1`, [cutoff]);
  await query(`DELETE FROM report_request_audit WHERE created_at < $1`, [cutoff]);
  try {
    await query(`DELETE FROM openai_token_usage WHERE occurred_at < $1`, [cutoff]);
  } catch (error) {
    if (!isMissingUsageTable(error)) {
      throw error;
    }
  }
  if (String(process.env.ANALYTICS_PURGE_CONVERSATIONS || "").toLowerCase() === "true") {
    await query(`DELETE FROM messages WHERE created_at < $1`, [cutoff]);
  }
  return { reports: (expired.rows || []).length };
}

async function notifyReport(phone, link, send = sendTextMessage) {
  if (!phone) {
    return;
  }
  const body = link
    ? `Your report is ready. This link expires and is not public: ${link}`
    : "Your report is ready in the dashboard. A public link was not created.";
  await send({ to: phone, body });
}

module.exports = {
  reportDir,
  templatePath,
  tokenHash,
  audit,
  createReportRecord,
  handleWhatsAppReport,
  buildReportFile,
  purgeExpired,
  notifyReport,
  withinRateLimit,
};
