const crypto = require("crypto");
const { logger } = require("../../utils/logger");

const SOURCES = new Set([
  "reply",
  "embedding",
  "memory",
  "outcome",
  "faq",
  "analytics",
]);

const SOURCE_LABELS = {
  reply: "Customer replies",
  embedding: "Guide embeddings",
  memory: "Conversation memory",
  outcome: "Outcome checks",
  faq: "FAQ grouping",
  analytics: "Analytics",
};

function sourceLabel(source) {
  return SOURCE_LABELS[source] || String(source || "Other");
}

function firstNumber(...values) {
  for (const value of values) {
    if (value === null || value === undefined || value === "") {
      continue;
    }
    const number = Number(value);
    if (Number.isFinite(number) && number >= 0) {
      return number;
    }
  }
  return null;
}

function readModelUsage(response) {
  const usage = response && response.usage;
  if (!usage || typeof usage !== "object") {
    return null;
  }
  const input = firstNumber(usage.input_tokens, usage.prompt_tokens);
  const output = firstNumber(usage.output_tokens, usage.completion_tokens);
  const total = firstNumber(usage.total_tokens);
  const cached = firstNumber(
    usage.input_cached_tokens,
    usage.input_tokens_details && usage.input_tokens_details.cached_tokens,
    usage.prompt_tokens_details && usage.prompt_tokens_details.cached_tokens
  );
  if (input === null && output === null && total === null) {
    return null;
  }
  const inputTokens = input || 0;
  const outputTokens = output || 0;
  return {
    inputTokens,
    outputTokens,
    totalTokens: total === null ? inputTokens + outputTokens : total,
    cachedTokens: cached || 0,
    requests: 1,
    model: typeof response.model === "string" ? response.model : null,
    idempotencyKey: typeof response.id === "string" && response.id ? response.id : null,
  };
}

function unrecordedUsage() {
  return {
    status: "Not recorded",
    requests: "Not recorded",
    inputTokens: "Not recorded",
    outputTokens: "Not recorded",
    totalTokens: "Not recorded",
    cachedTokens: "Not recorded",
  };
}

function isMissingUsageTable(error) {
  return /no such (table|column)|does not exist/i.test(
    String(error && error.message ? error.message : "")
  );
}

async function insertUsage(query, row) {
  await query(
    `
      INSERT INTO openai_token_usage (
        occurred_at, source, model, input_tokens, output_tokens, total_tokens,
        cached_tokens, requests, conversation_id, idempotency_key
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      ON CONFLICT (idempotency_key) DO NOTHING
    `,
    [
      row.occurredAt,
      row.source,
      row.model,
      row.inputTokens,
      row.outputTokens,
      row.totalTokens,
      row.cachedTokens,
      row.requests,
      row.conversationId,
      row.idempotencyKey,
    ]
  );
}

async function noteModelUsage(source, response, extra = {}) {
  const usage = readModelUsage(response);
  if (!usage || !SOURCES.has(source)) {
    return;
  }
  const row = {
    occurredAt: extra.occurredAt || new Date().toISOString(),
    source,
    model: usage.model || extra.model || null,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    totalTokens: usage.totalTokens,
    cachedTokens: usage.cachedTokens,
    requests: usage.requests,
    conversationId:
      typeof extra.conversationId === "string" && extra.conversationId
        ? extra.conversationId
        : null,
    idempotencyKey: usage.idempotencyKey || extra.idempotencyKey || crypto.randomUUID(),
  };
  try {
    const { pool } = require("../../config/db");
    const query = extra.query || pool.query.bind(pool);
    try {
      await insertUsage(query, row);
    } catch (error) {
      if (row.conversationId && /foreign key|constraint/i.test(String(error.message))) {
        await insertUsage(query, { ...row, conversationId: null });
        return;
      }
      throw error;
    }
  } catch (error) {
    if (!isMissingUsageTable(error)) {
      logger.error("Token usage was not recorded", { message: error.message });
    }
  }
}

module.exports = {
  SOURCES,
  sourceLabel,
  readModelUsage,
  unrecordedUsage,
  isMissingUsageTable,
  noteModelUsage,
};
