const { pool } = require("../../config/db");
const { logger } = require("../../utils/logger");
const { toCanonicalWhatsappDigits } = require("../contactRules");
const { sendTextMessage, readWebhookSignals } = require("../whatsappService");
const { isExplicitClose } = require("./intent");
const { recordInboundRating } = require("./feedback");
const { handleWhatsAppReport } = require("./reports");
const { enqueueJob, analyticsReady } = require("./store");
const { processDueJobs, queueTurn } = require("./runner");
const { scheduleBackground } = require("./schedule");
const { persistInboundEvent, persistOutboundReply } = require("../conversationService");

function stamp(value) {
  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric > 1000000000) {
    return new Date(numeric * 1000).toISOString();
  }
  const parsed = new Date(value || Date.now());
  return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
}

async function noteCompletedTurn(turn) {
  try {
    if (!turn || !(await analyticsReady())) {
      return;
    }
    if (turn.direction === "inbound") {
      await queueTurn({
        direction: "inbound",
        customerId: turn.customerId,
        conversationId: turn.conversationId,
        messageRowId: turn.messageRowId,
        whatsappMessageId: turn.whatsappMessageId,
        whatsappNumber: turn.whatsappNumber,
        explicitClose: Boolean(turn.explicitClose),
        at: turn.at || new Date().toISOString(),
        idempotencyKey: `turn:${turn.whatsappMessageId || turn.messageRowId}`,
      });
    }
    if (turn.direction === "outbound") {
      await queueTurn({
        direction: "outbound",
        customerId: turn.customerId,
        conversationId: turn.conversationId,
        error: turn.error || null,
        whatsappMessageId: turn.whatsappMessageId,
        at: turn.at || new Date().toISOString(),
        idempotencyKey: `turn-out:${turn.whatsappMessageId || turn.conversationId}`,
      });
      if (!turn.error && turn.conversationId) {
        await enqueueJob({
          jobType: "classify_outcome",
          payload: {
            conversationId: turn.conversationId,
            customerId: turn.customerId,
          },
          idempotencyKey: `outcome:${turn.conversationId}`,
        });
      }
    }
    scheduleBackground(() => processDueJobs());
  } catch (error) {
    logger.error("Analytics turn was not recorded", {
      message: error.message,
    });
  }
}

async function onReport(event) {
  try {
    if (!(await analyticsReady())) {
      return { handled: false };
    }
    const result = await handleWhatsAppReport(event);
    if (result.handled) {
      try {
        const inbound = await persistInboundEvent(event);
        if (inbound && inbound.conversationId && result.reply) {
          await persistOutboundReply({
            conversationId: inbound.conversationId,
            reply: result.reply,
          });
        }
      } catch (error) {
        logger.error("Report request was not stored on the conversation", {
          message: error.message,
        });
      }
      if (result.decision === "accepted") {
        scheduleBackground(() => processDueJobs());
      }
    }
    return result;
  } catch (error) {
    logger.error("Report request failed", { message: error.message });
    return { handled: false };
  }
}

async function onRating(event, send = sendTextMessage) {
  try {
    if (!(await analyticsReady())) {
      return { handled: false };
    }
    const result = await recordInboundRating(event);
    if (result.reply) {
      await send({ to: event.customerNumber, body: result.reply });
    }
    return { handled: true, ...result };
  } catch (error) {
    logger.error("Rating was not recorded", { message: error.message });
    return { handled: false };
  }
}

async function noteWebhookSignals(payload) {
  try {
    if (!(await analyticsReady())) {
      return;
    }
    const signals = readWebhookSignals(payload);
    for (const status of signals.deliveries) {
      if (!["sent", "delivered", "read", "failed"].includes(status.status)) {
        continue;
      }
      await pool.query(
        `
          UPDATE whatsapp_template_deliveries
          SET status = $2, status_at = $3
          WHERE whatsapp_message_id = $1
        `,
        [status.id, status.status, stamp(status.timestamp)]
      );
    }
    for (const update of signals.templateUpdates) {
      if (!update.name || !update.language || !update.event) {
        continue;
      }
      const now = new Date().toISOString();
      await pool.query(
        `
          INSERT INTO whatsapp_templates (
            name, language, status, rejected_reason, last_status_at
          ) VALUES ($1, $2, $3, $4, $5)
          ON CONFLICT (name, language) DO UPDATE
          SET status = excluded.status,
              rejected_reason = excluded.rejected_reason,
              last_status_at = excluded.last_status_at
        `,
        [update.name, update.language, update.event, update.reason, now]
      );
    }
  } catch (error) {
    logger.error("WhatsApp analytics signal failed", { message: error.message });
  }
}

function canonical(value) {
  return toCanonicalWhatsappDigits(value);
}

module.exports = {
  noteCompletedTurn,
  onReport,
  onRating,
  noteWebhookSignals,
  isExplicitClose,
  canonical,
};
