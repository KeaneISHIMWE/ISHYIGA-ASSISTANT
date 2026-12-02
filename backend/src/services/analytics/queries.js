const { countOrZero, maskWhatsappNumber, satisfactionPercent, textOrMissing } = require("./present");
const { isMissingUsageTable, sourceLabel, unrecordedUsage } = require("./tokenUsage");

function dialect() {
  if (process.env.ANALYTICS_DIALECT === "sqlite" || globalThis.__ISHYIGA_D1) {
    return "sqlite";
  }
  return "postgres";
}

function dayExpr(column) {
  if (dialect() === "sqlite") {
    return `date(datetime(replace(substr(${column}, 1, 19), 'T', ' '), '+2 hours'))`;
  }
  return `to_char(${column} AT TIME ZONE 'Africa/Kigali', 'YYYY-MM-DD')`;
}

function hourExpr(column) {
  if (dialect() === "sqlite") {
    return `CAST(strftime('%H', datetime(replace(substr(${column}, 1, 19), 'T', ' '), '+2 hours')) AS INTEGER)`;
  }
  return `EXTRACT(HOUR FROM ${column} AT TIME ZONE 'Africa/Kigali')::int`;
}

function durationSql(start, end) {
  if (dialect() === "sqlite") {
    return `
      SELECT AVG(duration_seconds) AS average_seconds, COUNT(*) AS conversations
      FROM (
        SELECT (julianday(MAX(created_at)) - julianday(MIN(created_at))) * 86400.0 AS duration_seconds
        FROM messages
        WHERE created_at >= ${start} AND created_at < ${end}
        GROUP BY conversation_id
      ) durations
    `;
  }
  return `
    SELECT AVG(EXTRACT(EPOCH FROM (last_at - first_at))) AS average_seconds,
           COUNT(*) AS conversations
    FROM (
      SELECT MIN(created_at) AS first_at, MAX(created_at) AS last_at
      FROM messages
      WHERE created_at >= ${start} AND created_at < ${end}
      GROUP BY conversation_id
    ) durations
  `;
}

function withBoundParams(sql, params) {
  if (!params || !params.length) {
    return sql;
  }
  const touch = params.map((_, index) => `$${index + 1} = $${index + 1}`).join(" AND ");
  return sql.replace(/\bWHERE\b/i, `WHERE (${touch}) AND`);
}

async function one(query, sql, params) {
  const result = await query(withBoundParams(sql, params), params);
  return (result.rows && result.rows[0]) || {};
}

async function many(query, sql, params) {
  const result = await query(withBoundParams(sql, params), params);
  return result.rows || [];
}

function hourLabel(hour) {
  const start = String(hour).padStart(2, "0");
  const end = String((Number(hour) + 1) % 24).padStart(2, "0");
  return `${start}:00–${end}:00 Africa/Kigali`;
}

async function loadReport(query, bounds, filters = {}) {
  const params = [];
  const add = (value) => {
    params.push(value);
    return `$${params.length}`;
  };
  const start = add(bounds.startUtc);
  const end = add(bounds.endUtc);
  const customer = filters.customer ? add(filters.customer) : null;
  const developer = filters.developer ? add(filters.developer) : null;
  const activityType = filters.activityType ? add(filters.activityType) : null;
  const limit = add(filters.limit || 50);
  const offset = add(filters.offset || 0);
  const customerSql = customer
    ? `AND (cu.whatsapp_number = ${customer} OR cu.whatsapp_digits = ${customer})`
    : "";
  const messageCustomer = customer
    ? `AND EXISTS (
         SELECT 1 FROM conversations cf
         JOIN customers cu ON cu.id = cf.customer_id
         WHERE cf.id = m.conversation_id ${customerSql}
       )`
    : "";

  const totals = await one(
    query,
    `
      SELECT
        COUNT(*) AS messages,
        SUM(CASE WHEN m.sender_type = 'customer' THEN 1 ELSE 0 END) AS inbound,
        SUM(CASE WHEN m.sender_type = 'assistant' THEN 1 ELSE 0 END) AS outbound,
        COUNT(DISTINCT c.customer_id) AS unique_customers,
        COUNT(DISTINCT m.conversation_id) AS conversations
      FROM messages m
      JOIN conversations c ON c.id = m.conversation_id
      JOIN customers cu ON cu.id = c.customer_id
      WHERE m.created_at >= ${start} AND m.created_at < ${end}
      ${customerSql}
    `,
    params
  );

  const returning = await one(
    query,
    `
      SELECT COUNT(*) AS returning_customers
      FROM (
        SELECT c.customer_id
        FROM messages m
        JOIN conversations c ON c.id = m.conversation_id
        JOIN customers cu ON cu.id = c.customer_id
        WHERE m.created_at >= ${start} AND m.created_at < ${end}
        ${customerSql}
        GROUP BY c.customer_id
        HAVING (
          SELECT COUNT(*) FROM conversations older
          WHERE older.customer_id = c.customer_id AND older.created_at < ${end}
        ) > 1
      ) returning_customers
    `,
    params
  );

  const frequent = await many(
    query,
    `
      SELECT cu.whatsapp_number AS whatsapp_number, COUNT(*) AS interactions
      FROM messages m
      JOIN conversations c ON c.id = m.conversation_id
      JOIN customers cu ON cu.id = c.customer_id
      WHERE m.created_at >= ${start} AND m.created_at < ${end}
      ${customerSql}
      GROUP BY cu.id, cu.whatsapp_number
      ORDER BY interactions DESC, cu.whatsapp_number ASC
      LIMIT ${limit} OFFSET ${offset}
    `,
    params
  );

  const duration = await one(query, durationSql(start, end), params);
  const daily = await many(
    query,
    `
      SELECT ${dayExpr("m.created_at")} AS day, COUNT(*) AS messages
      FROM messages m
      WHERE m.created_at >= ${start} AND m.created_at < ${end}
      ${messageCustomer}
      GROUP BY ${dayExpr("m.created_at")}
      ORDER BY day ASC
    `,
    params
  );
  const hourly = await many(
    query,
    `
      SELECT ${hourExpr("m.created_at")} AS hour, COUNT(*) AS messages
      FROM messages m
      WHERE m.created_at >= ${start} AND m.created_at < ${end}
      ${messageCustomer}
      GROUP BY ${hourExpr("m.created_at")}
      ORDER BY messages DESC, hour ASC
    `,
    params
  );

  const ratings = await one(
    query,
    `
      SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN f.rating >= 4 THEN 1 ELSE 0 END) AS positive
      FROM customer_feedback f
      JOIN conversations c ON c.id = f.conversation_id
      JOIN customers cu ON cu.id = c.customer_id
      WHERE f.received_at >= ${start} AND f.received_at < ${end}
      ${customerSql}
    `,
    params
  );
  const unanswered = await one(
    query,
    `
      SELECT COUNT(*) AS unanswered
      FROM conversations c
      JOIN customers cu ON cu.id = c.customer_id
      WHERE c.feedback_requested_at IS NOT NULL
        AND c.feedback_requested_at >= ${start}
        AND c.feedback_requested_at < ${end}
        AND NOT EXISTS (
          SELECT 1 FROM customer_feedback f WHERE f.conversation_id = c.id
        )
        ${customerSql}
    `,
    params
  );

  const faqMessages = await one(
    query,
    `
      SELECT COUNT(*) AS questions
      FROM messages m
      WHERE m.sender_type = 'customer'
        AND m.created_at >= ${start} AND m.created_at < ${end}
        ${messageCustomer}
    `,
    params
  );
  const faqAssigned = await one(
    query,
    `
      SELECT COUNT(*) AS assigned
      FROM faq_assignments a
      JOIN messages m ON m.id = a.message_id
      WHERE m.created_at >= ${start} AND m.created_at < ${end}
        ${messageCustomer}
    `,
    params
  );
  const faqGroups = await many(
    query,
    `
      SELECT g.label AS label, COUNT(*) AS questions
      FROM faq_assignments a
      JOIN faq_groups g ON g.id = a.group_id
      JOIN messages m ON m.id = a.message_id
      WHERE m.created_at >= ${start} AND m.created_at < ${end}
        ${messageCustomer}
      GROUP BY g.id, g.label
      ORDER BY questions DESC, g.label ASC
      LIMIT ${limit} OFFSET ${offset}
    `,
    params
  );

  const developerSql = developer ? `AND a.git_login = ${developer}` : "";
  const developers = await many(
    query,
    `
      SELECT a.git_login, i.display_name, a.activity_kind, a.status, a.title,
             a.occurred_at, a.repo, a.sha, a.pr_number
      FROM developer_activities a
      LEFT JOIN developer_identities i ON i.git_login = a.git_login
      WHERE a.occurred_at >= ${start} AND a.occurred_at < ${end}
      ${developerSql}
      ORDER BY a.occurred_at DESC, a.id DESC
      LIMIT ${limit} OFFSET ${offset}
    `,
    params
  );

  const eventTypeSql = activityType ? `AND e.event_type = ${activityType}` : "";
  const events = await many(
    query,
    `
      SELECT e.event_type, e.description, e.occurred_at, e.source
      FROM analytics_events e
      WHERE e.occurred_at >= ${start} AND e.occurred_at < ${end}
      ${eventTypeSql}
      ORDER BY e.occurred_at DESC, e.id DESC
      LIMIT ${limit} OFFSET ${offset}
    `,
    params
  );
  const system = await one(
    query,
    `
      SELECT
        SUM(CASE WHEN event_type = 'system_error' THEN 1 ELSE 0 END) AS errors,
        SUM(CASE WHEN event_type = 'system_updated' THEN 1 ELSE 0 END) AS updates
      FROM analytics_events
      WHERE occurred_at >= ${start} AND occurred_at < ${end}
    `,
    params
  );

  let recordedTokens = { ...unrecordedUsage(), bySource: "Not recorded" };
  try {
    const tokenTotals = await one(
      query,
      `
        SELECT
          COALESCE(SUM(input_tokens), 0) AS input_tokens,
          COALESCE(SUM(output_tokens), 0) AS output_tokens,
          COALESCE(SUM(total_tokens), 0) AS total_tokens,
          COALESCE(SUM(cached_tokens), 0) AS cached_tokens,
          COALESCE(SUM(requests), 0) AS requests
        FROM openai_token_usage
        WHERE occurred_at >= ${start} AND occurred_at < ${end}
      `,
      params
    );
    const tokenSources = await many(
      query,
      `
        SELECT
          source,
          COALESCE(SUM(input_tokens), 0) AS input_tokens,
          COALESCE(SUM(output_tokens), 0) AS output_tokens,
          COALESCE(SUM(total_tokens), 0) AS total_tokens,
          COALESCE(SUM(requests), 0) AS requests
        FROM openai_token_usage
        WHERE occurred_at >= ${start} AND occurred_at < ${end}
        GROUP BY source
        ORDER BY SUM(total_tokens) DESC, source ASC
      `,
      params
    );
    recordedTokens = {
      status: "recorded",
      requests: countOrZero(tokenTotals.requests),
      inputTokens: countOrZero(tokenTotals.input_tokens),
      outputTokens: countOrZero(tokenTotals.output_tokens),
      totalTokens: countOrZero(tokenTotals.total_tokens),
      cachedTokens: countOrZero(tokenTotals.cached_tokens),
      bySource: tokenSources.map((row) => ({
        source: row.source,
        label: sourceLabel(row.source),
        requests: countOrZero(row.requests),
        inputTokens: countOrZero(row.input_tokens),
        outputTokens: countOrZero(row.output_tokens),
        totalTokens: countOrZero(row.total_tokens),
      })),
    };
  } catch (error) {
    if (!isMissingUsageTable(error)) {
      throw error;
    }
  }

  const busiestDay = daily.length
    ? daily.reduce((best, row) =>
        countOrZero(row.messages) > countOrZero(best.messages) ? row : best
      )
    : null;
  const busiestHour = hourly[0] && hourly[0].hour !== null && hourly[0].hour !== undefined
    ? hourly[0]
    : null;
  const questionCount = countOrZero(faqMessages.questions);
  const assignedCount = countOrZero(faqAssigned.assigned);
  const faqStatus = questionCount > 0 && assignedCount === 0 ? "Not recorded" : "recorded";

  return {
    range: bounds,
    messages: {
      total: countOrZero(totals.messages),
      inbound: countOrZero(totals.inbound),
      outbound: countOrZero(totals.outbound),
    },
    customers: {
      unique: countOrZero(totals.unique_customers),
      returning: countOrZero(returning.returning_customers),
      frequent: frequent.map((row) => ({
        whatsappNumber: maskWhatsappNumber(row.whatsapp_number),
        interactions: countOrZero(row.interactions),
      })),
    },
    conversations: {
      count: countOrZero(totals.conversations),
      averageDurationSeconds:
        duration.average_seconds === null || duration.average_seconds === undefined
          ? "Not recorded"
          : Math.round(Number(duration.average_seconds)),
    },
    activity: {
      daily: daily.map((row) => ({
        day: row.day,
        messages: countOrZero(row.messages),
      })),
      hourly: hourly.map((row) => ({
        hour: Number(row.hour),
        label: hourLabel(row.hour),
        messages: countOrZero(row.messages),
      })),
      busiestDay: busiestDay ? `${busiestDay.day} (${countOrZero(busiestDay.messages)})` : "Not recorded",
      busiestHour: busiestHour
        ? `${hourLabel(busiestHour.hour)} (${countOrZero(busiestHour.messages)})`
        : "Not recorded",
    },
    satisfaction: {
      percent: satisfactionPercent(ratings.positive, ratings.total),
      positive: countOrZero(ratings.positive),
      total: countOrZero(ratings.total),
      unanswered: countOrZero(unanswered.unanswered),
    },
    faqs: {
      status: faqStatus,
      groups:
        faqStatus === "Not recorded"
          ? "Not recorded"
          : faqGroups.map((row) => ({
              label: textOrMissing(row.label),
              questions: countOrZero(row.questions),
            })),
    },
    developers: developers.map((row) => ({
      login: row.git_login,
      person: textOrMissing(row.display_name),
      kind: row.activity_kind,
      status: row.status,
      title: textOrMissing(row.title),
      occurredAt: row.occurred_at,
      repo: textOrMissing(row.repo),
    })),
    system: {
      errors: countOrZero(system.errors),
      updates: countOrZero(system.updates),
    },
    tokens: {
      recorded: recordedTokens,
      account: unrecordedUsage(),
    },
    timeline: events.length
      ? events.map((row) => ({
          type: row.event_type,
          description: textOrMissing(row.description),
          occurredAt: row.occurred_at,
          source: textOrMissing(row.source),
        }))
      : "Not recorded",
  };
}

function conclusionFromReport(report) {
  const lines = [];
  if (report.satisfaction.unanswered > 0) {
    lines.push(
      `Follow up on ${report.satisfaction.unanswered} conversation${report.satisfaction.unanswered === 1 ? "" : "s"} where a rating was requested and none was recorded.`
    );
  }
  if (typeof report.satisfaction.percent === "number" && report.satisfaction.percent < 80) {
    lines.push("Review the conversations rated 1, 2, or 3.");
  }
  if (report.activity.busiestHour !== "Not recorded") {
    lines.push(`The recorded peak is ${report.activity.busiestHour}.`);
  }
  const accountTokens = report.tokens && report.tokens.account;
  const recorded = report.tokens && report.tokens.recorded;
  if (accountTokens && accountTokens.status === "recorded") {
    lines.push(`OpenAI account usage in this period is ${accountTokens.totalTokens} tokens.`);
  } else if (recorded && recorded.status === "recorded" && recorded.totalTokens > 0) {
    lines.push(`Recorded OpenAI usage in this period is ${recorded.totalTokens} tokens.`);
  }
  return lines.length ? lines.join(" ") : "Not recorded";
}

function usageField(section, key) {
  if (!section || section.status !== "recorded") {
    return "Not recorded";
  }
  return String(section[key]);
}

function headlineTokens(report) {
  const account = report.tokens && report.tokens.account;
  const recorded = report.tokens && report.tokens.recorded;
  if (account && account.status === "recorded") {
    return String(account.totalTokens);
  }
  if (recorded && recorded.status === "recorded") {
    return String(recorded.totalTokens);
  }
  return "Not recorded";
}

function sourceSummary(recorded) {
  if (!recorded || recorded.status !== "recorded") {
    return "Not recorded";
  }
  if (!Array.isArray(recorded.bySource) || recorded.bySource.length === 0) {
    return "0";
  }
  return recorded.bySource
    .map(
      (row) =>
        `${row.label} ${row.totalTokens} (${row.inputTokens} in, ${row.outputTokens} out, ${row.requests} calls)`
    )
    .join("\n");
}

function reportTokens(report, generatedAt) {
  const frequent = Array.isArray(report.customers.frequent) && report.customers.frequent.length
    ? report.customers.frequent
        .map((row) => `${row.whatsappNumber} ${row.interactions}`)
        .join("\n")
    : "Not recorded";
  const faqs = Array.isArray(report.faqs.groups)
    ? report.faqs.groups.map((row) => `${row.label} ${row.questions}`).join("\n") || "0"
    : "Not recorded";
  const daily = report.activity.daily.length
    ? report.activity.daily.map((row) => `${row.day} ${row.messages}`).join("\n")
    : "Not recorded";
  const developers = report.developers.length
    ? report.developers
        .map((row) => `${row.occurredAt} ${row.login} ${row.status} ${row.title}`)
        .join("\n")
    : "Not recorded";
  const timeline = Array.isArray(report.timeline)
    ? report.timeline.map((row) => `${row.occurredAt} ${row.type} ${row.description}`).join("\n")
    : "Not recorded";
  return {
    COVER_RANGE: `${report.range.startDate} to ${report.range.endDate} Africa/Kigali`,
    COVER_GENERATED: generatedAt,
    EXEC_CUSTOMERS: String(report.customers.unique),
    EXEC_CONVERSATIONS: String(report.conversations.count),
    EXEC_MESSAGES: String(report.messages.total),
    EXEC_SATISFACTION: String(report.satisfaction.percent),
    EXEC_TOKENS: headlineTokens(report),
    EXEC_BUSIEST: report.activity.busiestDay,
    CUST_UNIQUE: String(report.customers.unique),
    CUST_RETURNING: String(report.customers.returning),
    CUST_FREQUENT: frequent,
    FAQ_SUMMARY: faqs,
    ACTIVITY_BUSIEST_DAY: report.activity.busiestDay,
    ACTIVITY_BUSIEST_HOUR: report.activity.busiestHour,
    ACTIVITY_DAILY: daily,
    SAT_PERCENT: String(report.satisfaction.percent),
    SAT_RATINGS: report.satisfaction.total
      ? `${report.satisfaction.positive} of ${report.satisfaction.total} ratings are 4 or 5`
      : "Not recorded",
    SAT_UNANSWERED: String(report.satisfaction.unanswered),
    DEV_SUMMARY: developers,
    SYS_ERRORS: String(report.system.errors),
    SYS_UPDATES: String(report.system.updates),
    TOKENS_CALLS: usageField(report.tokens && report.tokens.recorded, "requests"),
    TOKENS_INPUT: usageField(report.tokens && report.tokens.recorded, "inputTokens"),
    TOKENS_OUTPUT: usageField(report.tokens && report.tokens.recorded, "outputTokens"),
    TOKENS_TOTAL: usageField(report.tokens && report.tokens.recorded, "totalTokens"),
    TOKENS_CACHED: usageField(report.tokens && report.tokens.recorded, "cachedTokens"),
    TOKENS_BY_SOURCE: sourceSummary(report.tokens && report.tokens.recorded),
    TOKENS_ACCOUNT_CALLS: usageField(report.tokens && report.tokens.account, "requests"),
    TOKENS_ACCOUNT_INPUT: usageField(report.tokens && report.tokens.account, "inputTokens"),
    TOKENS_ACCOUNT_OUTPUT: usageField(report.tokens && report.tokens.account, "outputTokens"),
    TOKENS_ACCOUNT_TOTAL: usageField(report.tokens && report.tokens.account, "totalTokens"),
    TIMELINE: timeline,
    CONCLUSION: conclusionFromReport(report),
  };
}

module.exports = {
  dialect,
  dayExpr,
  hourExpr,
  loadReport,
  reportTokens,
  conclusionFromReport,
  headlineTokens,
};
