const { logger } = require("../utils/logger");
const {
  generateReply,
  ESCALATION_REPLY,
  FALLBACK_REPLY,
  resolveCustomerFacingFailure,
} = require("../services/openaiService");
const { loadClientPromptContext } = require("../services/clientProfileService");
const { applyPhoneRegistration } = require("../services/phoneRegistrationTicket");
const {
  persistInboundEvent,
  persistOutboundReply,
  loadRecentHistory,
} = require("../services/conversationService");
const {
  loadConversationSummary,
  maybeRefreshConversationMemory,
} = require("../services/conversationMemoryService");
const {
  verifyWebhook,
  isValidSignature,
  processIncomingMessage,
  sendTextMessage,
  markReadAndShowTyping,
  downloadWhatsAppMedia,
  logProcessedEvents,
  maskPhoneNumber,
  getVerifyToken,
  getAppSecret,
} = require("../services/whatsappService");
const { ingestQualityWebhook, refreshQuality } = require("../services/whatsappQuality");
const {
  noteCompletedTurn,
  noteWebhookSignals,
  onReport,
  onRating,
  isExplicitClose,
  canonical,
} = require("../services/analytics/collect");

const TYPING_MIN_VISIBLE_MS = 2_000;
const IMAGE_UNREADABLE_REPLY =
  "I received your screenshot, but I could not open it. Please send it again, or describe the error you see.";

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function waitForTypingWindow(startedAt, minMs, nowFn, sleepFn) {
  const remaining = minMs - (nowFn() - startedAt);
  if (remaining > 0) {
    await sleepFn(remaining);
  }
}

async function generateRepliesForInboundEvents(
  events,
  generateReplyFn = generateReply
) {
  const replies = [];

  for (const event of events) {
    if (!event || event.kind !== "text" || !event.message) {
      continue;
    }

    try {
      const result = await generateReplyFn({ message: event.message });
      logger.info("OpenAI reply generated", {
        ok: result.ok,
        error: result.error || null,
      });
      replies.push({
        messageId: event.messageId,
        customerNumber: event.customerNumber,
        ok: result.ok,
        reply: result.reply,
        error: result.error || null,
      });
    } catch (_error) {
      logger.error("OpenAI request failed", { reason: "unhandled" });
      replies.push({
        messageId: event.messageId,
        customerNumber: event.customerNumber,
        ok: false,
        reply: FALLBACK_REPLY,
        error: "unhandled",
      });
    }
  }

  return replies;
}

async function sendGeneratedReplies(
  replies,
  sendTextMessageFn = sendTextMessage
) {
  const results = [];

  for (const item of replies) {
    if (!item || !item.customerNumber || !item.reply) {
      continue;
    }

    try {
      const sent = await sendTextMessageFn({
        to: item.customerNumber,
        body: item.reply,
      });
      logger.info("WhatsApp reply sent", {
        messageId: item.messageId,
        ok: sent.ok,
        error: sent.error || null,
        customer: maskPhoneNumber(item.customerNumber),
      });
      results.push({
        messageId: item.messageId,
        ok: sent.ok,
        outboundId: sent.outboundId || null,
        error: sent.error || null,
      });
    } catch (_error) {
      logger.error("WhatsApp send failed", { reason: "unhandled" });
      results.push({
        messageId: item.messageId,
        ok: false,
        outboundId: null,
        error: "unhandled",
      });
    }
  }

  return results;
}

async function processTextEvents(
  events,
  {
    persistInbound = persistInboundEvent,
    loadHistory = loadRecentHistory,
    loadConversationSummaryFn = loadConversationSummary,
    refreshConversationMemoryFn = maybeRefreshConversationMemory,
    generateReplyFn = generateReply,
    sendTextMessageFn = sendTextMessage,
    markReadAndShowTypingFn = markReadAndShowTyping,
    downloadMediaFn = downloadWhatsAppMedia,
    persistOutbound = persistOutboundReply,
    loadClientProfileFn = loadClientPromptContext,
    afterTurn = null,
    handleReport = null,
    handleRating = null,
    applyPhoneRegistrationFn = applyPhoneRegistration,
    typingMinVisibleMs = TYPING_MIN_VISIBLE_MS,
    nowFn = Date.now,
    sleepFn = sleep,
  } = {}
) {
  const results = [];

  for (const event of events) {
    if (!event) {
      continue;
    }

    if (event.kind === "rating") {
      if (handleRating) {
        try {
          await handleRating(event);
        } catch (_error) {
          logger.error("Rating handler failed");
        }
      }
      results.push({
        messageId: event.messageId,
        skipped: "rating",
      });
      continue;
    }

    if ((event.kind !== "text" && event.kind !== "image") || !event.message) {
      continue;
    }

    if (event.kind === "text" && handleReport) {
      try {
        const report = await handleReport(event);
        if (report && report.handled) {
          results.push({
            messageId: event.messageId,
            skipped: "report",
            decision: report.decision || null,
          });
          continue;
        }
      } catch (_error) {
        logger.error("Report handler failed");
      }
    }

    const typingStartedAt = nowFn();

    try {
      await markReadAndShowTypingFn({ messageId: event.messageId });
    } catch (_error) {
      logger.error("WhatsApp read/typing failed", { reason: "unhandled" });
    }

    const inbound = await persistInbound(event);

    if (inbound.duplicate) {
      logger.info("Duplicate WhatsApp message skipped", {
        messageId: event.messageId,
        customer: maskPhoneNumber(event.customerNumber),
      });
      results.push({
        messageId: event.messageId,
        conversationId: inbound.conversationId || null,
        persistedInbound: true,
        reply: null,
        sent: false,
        skipped: "duplicate",
      });
      continue;
    }

    let history = [];
    let conversationSummary = "";
    if (inbound.ok && inbound.conversationId) {
      try {
        history = await loadHistory(inbound.conversationId, {
          excludeWhatsappMessageId: event.messageId,
        });
      } catch (_error) {
        logger.error("History load failed");
        history = [];
      }

      try {
        conversationSummary = await loadConversationSummaryFn(
          inbound.conversationId
        );
      } catch (_error) {
        logger.error("Conversation summary load failed");
        conversationSummary = "";
      }
    }

    let generated;

    try {
      let image = null;
      if (event.kind === "image") {
        const media = await downloadMediaFn({ mediaId: event.mediaId });
        if (!media || !media.ok || !media.dataUrl) {
          generated = {
            ok: false,
            reply: IMAGE_UNREADABLE_REPLY,
            error: (media && media.error) || "media_failed",
          };
        } else {
          image = { dataUrl: media.dataUrl };
        }
      }

      if (!generated) {
        let clientContext = "";
        let clientLookup = null;
        try {
          clientLookup = await loadClientProfileFn({
            phoneNumber: event.customerNumber,
            message: event.message,
            history,
          });
          clientContext =
            clientLookup && clientLookup.clientContext
              ? clientLookup.clientContext
              : "";
        } catch (_error) {
          logger.error("Client profile lookup failed", {
            reason: "unhandled",
          });
        }

        try {
          const registration = await applyPhoneRegistrationFn({
            lookup: clientLookup,
            message: event.message,
            history,
            phone: event.customerNumber,
            customerName: event.customerName || "",
            conversationId: inbound.conversationId || null,
          });
          clientContext = registration.clientContext || clientContext;
          try {
            const { loadLearningContext } = require("../services/aiStudio/learningContext");
            const learning = await loadLearningContext({
              phone: event.customerNumber,
              question: event.message,
            });
            if (learning) {
              clientContext = [clientContext, learning].filter(Boolean).join("\n\n");
            }
          } catch (learningError) {
            logger.error("Learning context failed", {
              message: learningError.message,
            });
          }
          if (registration.reply) {
            generated = {
              ok: registration.ok !== false,
              reply: registration.reply,
            };
          }
        } catch (_error) {
          logger.error("Registration ticket check failed", {
            reason: "unhandled",
          });
        }

        if (!generated) {
          generated = await generateReplyFn({
            message: event.message,
            history,
            image,
            clientContext,
            conversationSummary,
            conversationId: inbound && inbound.conversationId,
          });
        }
      }
    } catch (_error) {
      logger.error("OpenAI request failed", { reason: "unhandled" });
      generated = {
        ok: false,
        reply: FALLBACK_REPLY,
        error: "unhandled",
      };
    }

    if (!generated.ok && !String(generated.reply || "").trim()) {
      generated = {
        ...generated,
        reply: resolveCustomerFacingFailure({
          message: event.message,
          history,
          hasImage: event.kind === "image",
          reply: generated.reply,
        }),
      };
    }

    logger.info("OpenAI reply generated", {
      ok: generated.ok,
      error: generated.error || null,
    });

    await waitForTypingWindow(typingStartedAt, typingMinVisibleMs, nowFn, sleepFn);

    let sent = { ok: false, outboundId: null, error: null };
    const outboundBody =
      typeof generated.reply === "string" ? generated.reply.trim() : "";

    if (!outboundBody) {
      logger.info("WhatsApp reply skipped", {
        messageId: event.messageId,
        reason: "empty_reply",
        error: generated.error || null,
        customer: maskPhoneNumber(event.customerNumber),
      });
    } else {
      try {
        sent = await sendTextMessageFn({
          to: event.customerNumber,
          body: outboundBody,
        });
      } catch (_error) {
        logger.error("WhatsApp send failed", { reason: "unhandled" });
        sent = { ok: false, outboundId: null, error: "unhandled" };
      }

      logger.info("WhatsApp reply sent", {
        messageId: event.messageId,
        ok: sent.ok,
        error: sent.error || null,
        customer: maskPhoneNumber(event.customerNumber),
      });
    }

    if (inbound.ok && inbound.conversationId && generated.reply && sent.ok) {
      await persistOutbound({
        conversationId: inbound.conversationId,
        reply: generated.reply,
        outboundId: sent.outboundId || null,
      });
      try {
        await refreshConversationMemoryFn({
          conversationId: inbound.conversationId,
          recentHistory: history,
          currentMessage: event.message,
          assistantReply: generated.reply,
        });
      } catch (_error) {
        logger.error("Conversation memory refresh failed");
      }
    }

    results.push({
      messageId: event.messageId,
      conversationId: inbound.conversationId || null,
      persistedInbound: inbound.ok,
      reply: generated.reply,
      sent: sent.ok,
    });

    if (afterTurn && inbound.ok && inbound.conversationId) {
      try {
        await afterTurn({
          direction: "inbound",
          customerId: inbound.customerId,
          conversationId: inbound.conversationId,
          messageRowId: inbound.messageId,
          whatsappMessageId: event.messageId,
          whatsappNumber: canonical(event.customerNumber),
          explicitClose: event.kind === "text" && isExplicitClose(event.message),
          at: new Date().toISOString(),
        });
        if (sent.ok) {
          await afterTurn({
            direction: "outbound",
            customerId: inbound.customerId,
            conversationId: inbound.conversationId,
            whatsappMessageId: sent.outboundId || event.messageId,
            error: generated.ok ? null : generated.error || "unhandled",
            at: new Date().toISOString(),
          });
        }
      } catch (_error) {
        logger.error("Analytics turn hook failed");
      }
    }
  }

  return results;
}

function verify(req, res) {
  const result = verifyWebhook(
    {
      mode: req.query["hub.mode"],
      token: req.query["hub.verify_token"],
      challenge: req.query["hub.challenge"],
    },
    getVerifyToken()
  );

  if (!result.ok) {
    logger.warn("WhatsApp webhook verification failed");
    return res.status(result.statusCode).send("Forbidden");
  }

  logger.info("WhatsApp webhook verified");
  return res.status(200).type("text/plain").send(result.challenge);
}

async function receive(req, res) {
  logger.info("Incoming webhook received", {
    path: req.originalUrl,
  });

  const signature = isValidSignature(
    req.rawBody || Buffer.from(""),
    req.get("x-hub-signature-256"),
    getAppSecret()
  );

  if (signature.checked && !signature.valid) {
    logger.warn("WhatsApp webhook signature rejected");
    return res.status(403).json({ error: "Invalid signature" });
  }

  const result = processIncomingMessage(req.body);

  if (!result.ok) {
    logger.warn("WhatsApp webhook payload rejected", {
      error: result.error,
    });
    return res.status(result.statusCode).json({ error: result.error });
  }

  const quality = ingestQualityWebhook(req.body);
  if (quality.updated) {
    logger.info("WhatsApp quality webhook applied", {
      sending: quality.sending,
      qualityRating: quality.qualityRating,
      qualityColor: quality.qualityColor,
      pausedReason: quality.pausedReason,
      event: quality.event,
    });
  }

  logProcessedEvents(result.events);
  const followUp = [
    noteWebhookSignals(req.body).catch((error) => {
      logger.error("WhatsApp analytics signal failed", {
        message: error && error.message,
      });
    }),
    processTextEvents(result.events, {
      afterTurn: noteCompletedTurn,
      handleReport: onReport,
      handleRating: onRating,
    }),
  ];
  if (quality.needsPoll) {
    followUp.push(
      refreshQuality().catch((error) => {
        logger.error("WhatsApp quality refresh failed", {
          message: error && error.message,
        });
      })
    );
  }
  await Promise.all(followUp);
  res.status(200).json({ status: "received" });
}

module.exports = {
  verify,
  receive,
  generateRepliesForInboundEvents,
  sendGeneratedReplies,
  processTextEvents,
  TYPING_MIN_VISIBLE_MS,
  IMAGE_UNREADABLE_REPLY,
  ESCALATION_REPLY,
};
