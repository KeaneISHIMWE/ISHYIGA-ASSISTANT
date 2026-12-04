const { pool } = require("../../config/db");
const { logger } = require("../../utils/logger");
const { toCanonicalWhatsappDigits } = require("../contactRules");
const {
  sendSatisfactionList,
  sendSatisfactionTemplate,
} = require("../whatsappService");
const { saveRating } = require("./store");

const WINDOW_MS = 24 * 60 * 60 * 1000;
const BLOCKED_TEMPLATE_STATUSES = new Set([
  "REJECTED",
  "PAUSED",
  "DISABLED",
  "PENDING_DELETION",
]);

function missingSchema(error) {
  return /no such (table|column)|does not exist/i.test(
    String(error && error.message ? error.message : "")
  );
}

function templateName() {
  return process.env.SATISFACTION_TEMPLATE_NAME || "ishyiga_conversation_satisfaction";
}

function templateLanguage() {
  return process.env.SATISFACTION_TEMPLATE_LANGUAGE || "en";
}

async function requestFeedback(
  { conversationId, customerId, whatsappNumber, lastCustomerAt },
  query = pool.query.bind(pool),
  senders = {}
) {
  const existing = await query(
    `
      SELECT feedback_requested_at
      FROM conversations
      WHERE id = $1
    `,
    [conversationId]
  );
  const row = existing.rows && existing.rows[0];
  if (row && row.feedback_requested_at) {
    return { sent: false, reason: "already_requested" };
  }
  const rated = await query(
    "SELECT id FROM customer_feedback WHERE conversation_id = $1",
    [conversationId]
  );
  if (rated.rows && rated.rows.length) {
    return { sent: false, reason: "already_rated" };
  }

  const last = Date.parse(lastCustomerAt || "");
  const insideWindow = Number.isFinite(last) && Date.now() - last < WINDOW_MS;
  const sendList = senders.sendList || sendSatisfactionList;
  const sendTemplate = senders.sendTemplate || sendSatisfactionTemplate;
  let sent;
  let channel;

  if (insideWindow) {
    channel = "session";
    sent = await sendList({ to: whatsappNumber });
  } else {
    let status = null;
    try {
      const template = await query(
        `
          SELECT status FROM whatsapp_templates
          WHERE name = $1 AND language = $2
        `,
        [templateName(), templateLanguage()]
      );
      status = template.rows && template.rows[0] ? template.rows[0].status : null;
    } catch (error) {
      if (!missingSchema(error)) {
        throw error;
      }
    }
    if (BLOCKED_TEMPLATE_STATUSES.has(String(status || "").toUpperCase())) {
      logger.info("Satisfaction template is not approved", { status });
      return { sent: false, reason: "template_not_approved" };
    }
    channel = "template";
    sent = await sendTemplate({
      to: whatsappNumber,
      name: templateName(),
      language: templateLanguage(),
    });
  }

  if (!sent || !sent.ok) {
    throw new Error((sent && sent.error) || "satisfaction_send_failed");
  }

  const now = new Date().toISOString();
  await query(
    `
      UPDATE conversations
      SET feedback_requested_at = $2, feedback_request_channel = $3
      WHERE id = $1 AND feedback_requested_at IS NULL
    `,
    [conversationId, now, channel]
  );
  if (sent.outboundId) {
    await query(
      `
        INSERT INTO whatsapp_template_deliveries (
          template_name, language, conversation_id, customer_id,
          whatsapp_message_id, status, status_at
        ) VALUES ($1, $2, $3, $4, $5, 'sent', $6)
        ON CONFLICT (whatsapp_message_id) DO NOTHING
      `,
      [
        channel === "template" ? templateName() : "session_list",
        channel === "template" ? templateLanguage() : "en",
        conversationId,
        customerId,
        sent.outboundId,
        now,
      ]
    );
  }
  return { sent: true, channel, outboundId: sent.outboundId || null };
}

async function recordInboundRating(event, query = pool.query.bind(pool)) {
  const digits = toCanonicalWhatsappDigits(event.customerNumber);
  const score = Number(event.rating);
  if (!digits || score < 1 || score > 5) {
    return { ok: false, reply: "That rating was not recorded." };
  }
  const match = await query(
    `
      SELECT c.id, c.customer_id
      FROM conversations c
      JOIN customers cu ON cu.id = c.customer_id
      WHERE (cu.whatsapp_number = $1 OR cu.whatsapp_digits = $1)
        AND c.feedback_requested_at IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM customer_feedback f WHERE f.conversation_id = c.id
        )
      ORDER BY c.feedback_requested_at DESC
      LIMIT 1
    `,
    [digits]
  );
  const conversation = match.rows && match.rows[0];
  if (!conversation) {
    return {
      ok: false,
      reply: "That rating could not be matched to a conversation. It was not recorded.",
    };
  }
  const saved = await saveRating(
    {
      conversationId: conversation.id,
      customerId: conversation.customer_id,
      rating: score,
      source: event.ratingSource === "template" ? "template" : "session",
      whatsappMessageId: event.messageId,
      receivedAt: new Date().toISOString(),
    },
    query
  );
  if (saved.duplicate) {
    return { ok: true, duplicate: true, reply: "That conversation already has a rating." };
  }
  return { ok: true, duplicate: false, reply: "Thank you. Your rating was recorded." };
}

module.exports = {
  WINDOW_MS,
  requestFeedback,
  recordInboundRating,
  templateName,
  templateLanguage,
};
