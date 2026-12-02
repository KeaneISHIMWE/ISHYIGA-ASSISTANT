const { pool } = require("../config/db");
const { logger } = require("../utils/logger");
const { toCanonicalWhatsappDigits } = require("../services/contactRules");
const { analyticsReady } = require("../services/analytics/store");
const { boundsFromCivilDates, kigaliDate, addDays } = require("../services/analytics/time");
const { loadReport } = require("../services/analytics/queries");
const { fetchOpenAIAccountUsage } = require("../services/analytics/openaiUsage");
const { createReportRecord } = require("../services/analytics/reports");
const { scheduleBackground } = require("../services/analytics/schedule");
const { processDueJobs } = require("../services/analytics/runner");
const { tokenHash } = require("../services/analytics/reports");
const fs = require("fs");

function reportDownloadName(startDate, endDate) {
  const clean = (value) => String(value || "").replace(/[^\d-]/g, "");
  const start = clean(startDate);
  const end = clean(endDate);
  const range = start && end ? ` ${start} to ${end}` : "";
  return `Ishyiga report${range}.pptx`;
}

function page(req) {
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  return { limit, offset };
}

function resolveBounds(req) {
  const today = kigaliDate(new Date());
  const startDate = req.query.startDate || req.query.start || addDays(today, -29);
  const endDate = req.query.endDate || req.query.end || today;
  return boundsFromCivilDates(startDate, endDate);
}

async function withReport(req, res, select) {
  const bounds = resolveBounds(req);
  if (!bounds.ok) {
    return res.status(400).json({ error: bounds.error });
  }
  if (!(await analyticsReady())) {
    return res.status(503).json({
      error: "Analytics tables are not installed. Apply migration 009 after a backup.",
    });
  }
  try {
    const report = await loadReport(pool.query.bind(pool), bounds, {
      ...page(req),
      customer: req.query.customer
        ? toCanonicalWhatsappDigits(req.query.customer)
        : null,
      developer: req.query.developer ? String(req.query.developer).toLowerCase() : null,
      activityType: req.query.activityType || req.query.type || null,
    });
    return res.json(await select(report));
  } catch (error) {
    logger.error("Analytics query failed", { message: error.message });
    return res.status(500).json({ error: "Analytics query failed" });
  }
}

function overview(req, res) {
  return withReport(req, res, async (report) => {
    report.tokens.account = await fetchOpenAIAccountUsage(report.range);
    return {
      range: {
        startDate: report.range.startDate,
        endDate: report.range.endDate,
        timezone: "Africa/Kigali",
      },
      customers: report.customers.unique,
      returningCustomers: report.customers.returning,
      conversations: report.conversations.count,
      averageDurationSeconds: report.conversations.averageDurationSeconds,
      messages: report.messages,
      satisfaction: report.satisfaction.percent,
      busiestDay: report.activity.busiestDay,
      busiestHour: report.activity.busiestHour,
      tokens: report.tokens,
    };
  });
}

function customers(req, res) {
  return withReport(req, res, (report) => ({
    unique: report.customers.unique,
    returning: report.customers.returning,
    frequent: report.customers.frequent,
  }));
}

function conversations(req, res) {
  return withReport(req, res, (report) => ({
    count: report.conversations.count,
    averageDurationSeconds: report.conversations.averageDurationSeconds,
    messages: report.messages,
  }));
}

function faqs(req, res) {
  return withReport(req, res, (report) => report.faqs);
}

function activity(req, res) {
  return withReport(req, res, (report) => report.activity);
}

function satisfaction(req, res) {
  return withReport(req, res, (report) => report.satisfaction);
}

function developers(req, res) {
  return withReport(req, res, (report) => ({
    activities: report.developers,
    summary: report.developers.length ? "Recorded from GitHub events" : "Not recorded",
  }));
}

function systemActivities(req, res) {
  return withReport(req, res, (report) => ({
    errors: report.system.errors,
    updates: report.system.updates,
    timeline: report.timeline,
  }));
}

async function generate(req, res) {
  const bounds = boundsFromCivilDates(
    req.body && (req.body.startDate || req.body.start),
    req.body && (req.body.endDate || req.body.end)
  );
  if (!bounds.ok) {
    return res.status(400).json({ error: bounds.error });
  }
  if (!(await analyticsReady())) {
    return res.status(503).json({
      error: "Analytics tables are not installed. Apply migration 009 after a backup.",
    });
  }
  const created = await createReportRecord({
    reportType: (req.body && req.body.reportType) || "overview",
    bounds,
    notify: false,
  });
  scheduleBackground(() => processDueJobs());
  return res.status(202).json({ id: created.id, status: "pending" });
}

async function listReports(_req, res) {
  if (!(await analyticsReady())) {
    return res.status(503).json({
      error: "Analytics tables are not installed. Apply migration 009 after a backup.",
    });
  }
  const result = await pool.query(
    `
      SELECT id, report_type, period_start_date, period_end_date, status,
             created_at, expires_at, error
      FROM generated_reports
      ORDER BY created_at DESC, id DESC
      LIMIT 50
    `
  );
  return res.json({
    reports: (result.rows || []).map((row) => ({
      id: row.id,
      reportType: row.report_type,
      startDate: row.period_start_date,
      endDate: row.period_end_date,
      status: row.status,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      error: row.error || (row.status === "failed" ? "Not recorded" : null),
    })),
  });
}

async function getReport(req, res) {
  const result = await pool.query(
    `
      SELECT id, report_type, period_start_date, period_end_date, status,
             created_at, expires_at, error
      FROM generated_reports
      WHERE id = $1
    `,
    [req.params.id]
  );
  const row = result.rows && result.rows[0];
  if (!row) {
    return res.status(404).json({ error: "Report not recorded" });
  }
  return res.json({
    id: row.id,
    reportType: row.report_type,
    startDate: row.period_start_date,
    endDate: row.period_end_date,
    status: row.status,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    error: row.error ? row.error : row.status === "failed" ? "Not recorded" : null,
  });
}

async function downloadReport(req, res) {
  const result = await pool.query(
    `
      SELECT id, storage_key, status, expires_at, period_start_date, period_end_date
      FROM generated_reports
      WHERE id = $1
    `,
    [req.params.id]
  );
  const row = result.rows && result.rows[0];
  if (!row || row.status !== "ready" || !row.storage_key || !fs.existsSync(row.storage_key)) {
    return res.status(404).json({ error: "Report file is not recorded" });
  }
  if (row.expires_at && Date.parse(row.expires_at) < Date.now()) {
    return res.status(410).json({ error: "Report has expired" });
  }
  const token = req.query.token ? String(req.query.token) : "";
  if (token) {
    const hashed = tokenHash(token);
    const match = await pool.query(
      `
        SELECT id, expires_at FROM report_download_tokens
        WHERE report_id = $1 AND token_hash = $2
      `,
      [row.id, hashed]
    );
    const download = match.rows && match.rows[0];
    if (!download || Date.parse(download.expires_at) < Date.now()) {
      return res.status(401).json({ error: "Download link is not valid" });
    }
  }
  res.setHeader(
    "Content-Type",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation"
  );
  const fileName = reportDownloadName(row.period_start_date, row.period_end_date);
  res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
  return res.send(fs.readFileSync(row.storage_key));
}

module.exports = {
  overview,
  customers,
  conversations,
  faqs,
  activity,
  satisfaction,
  developers,
  systemActivities,
  generate,
  listReports,
  getReport,
  downloadReport,
};
