const { env } = require("../config/env");
const { logger } = require("../utils/logger");
const { safeEqual, sha256HmacHex } = require("../utils/crypto");
const { refreshQualityIfStale } = require("./whatsappQuality");

const WHATSAPP_OBJECT = "whatsapp_business_account";
const MESSAGES_FIELD = "messages";
const SEND_TIMEOUT_MS = 20_000;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/gif",
  "image/webp",
]);

function verifyWebhook({ mode, token, challenge }, expectedToken) {
  if (mode !== "subscribe" || !token || !challenge) {
    return { ok: false, statusCode: 403 };
  }

  if (!safeEqual(token, expectedToken)) {
    return { ok: false, statusCode: 403 };
  }

  return { ok: true, challenge: String(challenge) };
}

function isValidSignature(rawBody, signatureHeader, appSecret) {
  if (!appSecret) {
    return { checked: false, valid: true };
  }

  if (!signatureHeader || !signatureHeader.startsWith("sha256=")) {
    return { checked: true, valid: false };
  }

  const expected = sha256HmacHex(appSecret, rawBody);
  const received = signatureHeader.slice("sha256=".length);

  return { checked: true, valid: safeEqual(expected, received) };
}

function maskPhoneNumber(phoneNumber) {
  const digits = String(phoneNumber || "");
  if (digits.length < 4) {
    return "****";
  }
  return `****${digits.slice(-4)}`;
}

function extractTextFromMessage(message) {
  if (!message || typeof message !== "object") {
    return null;
  }

  if (message.type === "text" && message.text && typeof message.text.body === "string") {
    return message.text.body;
  }

  return null;
}

function extractInboundContent(message) {
  const text = extractTextFromMessage(message);
  if (text) {
    return {
      kind: "text",
      message: text,
      mediaId: null,
      mimeType: null,
    };
  }

  if (message && message.type === "image" && message.image && message.image.id) {
    const caption =
      typeof message.image.caption === "string" ? message.image.caption.trim() : "";
    return {
      kind: "image",
      message: caption || "[Screenshot]",
      mediaId: message.image.id,
      mimeType: message.image.mime_type || "image/jpeg",
    };
  }

  if (
    message &&
    message.type === "document" &&
    message.document &&
    message.document.id &&
    typeof message.document.mime_type === "string" &&
    message.document.mime_type.startsWith("image/")
  ) {
    const caption =
      typeof message.document.caption === "string"
        ? message.document.caption.trim()
        : "";
    return {
      kind: "image",
      message: caption || message.document.filename || "[Screenshot]",
      mediaId: message.document.id,
      mimeType: message.document.mime_type,
    };
  }

  const rating = extractRating(message);
  if (rating) {
    return {
      kind: "rating",
      message: rating.label,
      mediaId: null,
      mimeType: null,
      rating: rating.score,
      ratingSource: rating.source,
    };
  }

  return {
    kind: "unsupported",
    message: null,
    mediaId: null,
    mimeType: null,
  };
}

function scoreFromLabel(value) {
  const match = String(value || "").match(/\b([1-5])\b/);
  if (!match) {
    return null;
  }
  return Number(match[1]);
}

function extractRating(message) {
  if (!message || typeof message !== "object") {
    return null;
  }
  if (message.type === "interactive" && message.interactive) {
    const reply = message.interactive.list_reply || message.interactive.button_reply;
    const score = scoreFromLabel(reply && (reply.title || reply.id));
    if (!score) {
      return null;
    }
    return {
      score,
      label: String((reply && (reply.title || reply.id)) || score),
      source: message.interactive.list_reply ? "session" : "template",
    };
  }
  if (message.type === "button" && message.button) {
    const score = scoreFromLabel(message.button.text || message.button.payload);
    if (!score) {
      return null;
    }
    return {
      score,
      label: String(message.button.text || message.button.payload || score),
      source: "template",
    };
  }
  return null;
}

function digitsOnly(value) {
  return String(value || "").replace(/\D/g, "");
}

function isOwnBusinessMessage(message, metadata) {
  const from = digitsOnly(message && message.from);
  const display = digitsOnly(metadata && metadata.display_phone_number);
  return Boolean(from && display && from === display);
}

function isStaleInbound(timestamp, nowSec = Math.floor(Date.now() / 1000)) {
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || ts <= 0) {
    return false;
  }

  return nowSec - ts > 10 * 60;
}

function processIncomingMessage(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { ok: false, statusCode: 400, error: "Malformed webhook payload" };
  }

  if (payload.object !== WHATSAPP_OBJECT) {
    return { ok: false, statusCode: 404, error: "Unexpected webhook object" };
  }

  if (!Array.isArray(payload.entry)) {
    return { ok: false, statusCode: 400, error: "Malformed webhook payload" };
  }

  const events = [];

  for (const entry of payload.entry) {
    if (!entry || !Array.isArray(entry.changes)) {
      continue;
    }

    for (const change of entry.changes) {
      if (!change || change.field !== MESSAGES_FIELD || !change.value) {
        continue;
      }

      const contacts = Array.isArray(change.value.contacts)
        ? change.value.contacts
        : [];
      const nameByWaId = new Map(
        contacts
          .filter((contact) => contact && contact.wa_id)
          .map((contact) => [
            contact.wa_id,
            contact.profile && contact.profile.name
              ? contact.profile.name
              : null,
          ])
      );

      const statuses = Array.isArray(change.value.statuses) ? change.value.statuses : [];
      for (const status of statuses) {
        if (!status || status.status !== "failed") {
          continue;
        }
        const failure = Array.isArray(status.errors) && status.errors[0] ? status.errors[0] : {};
        logger.error("WhatsApp delivery failed", {
          code: failure.code || null,
          title: typeof failure.title === "string" ? failure.title.slice(0, 80) : null,
        });
      }

      const inboundMessages = Array.isArray(change.value.messages)
        ? change.value.messages
        : [];

      for (const message of inboundMessages) {
        if (!message || !message.from || !message.id) {
          continue;
        }

        if (isOwnBusinessMessage(message, change.value.metadata)) {
          logger.info("WhatsApp echo ignored", { messageId: message.id });
          continue;
        }

        if (isStaleInbound(message.timestamp)) {
          logger.info("WhatsApp stale message ignored", { messageId: message.id });
          continue;
        }

        const messageType = message.type || "unknown";
        const inbound = extractInboundContent(message);

        events.push({
          kind: inbound.kind,
          customerNumber: message.from,
          customerName: nameByWaId.get(message.from) || null,
          messageId: message.id,
          timestamp: message.timestamp || null,
          messageType,
          message: inbound.message,
          mediaId: inbound.mediaId,
          mimeType: inbound.mimeType,
          rating: inbound.rating || null,
          ratingSource: inbound.ratingSource || null,
        });
      }
    }
  }

  return { ok: true, events };
}

function getMessagesUrl(apiVersion, phoneNumberId) {
  return `https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`;
}

function normalizeImageMime(mimeType) {
  if (mimeType === "image/jpg") {
    return "image/jpeg";
  }
  return mimeType;
}

async function downloadWhatsAppMedia({
  mediaId,
  fetchFn = fetch,
  accessToken = env.whatsappAccessToken,
  apiVersion = env.whatsappApiVersion,
} = {}) {
  if (typeof mediaId !== "string" || !mediaId.trim()) {
    logger.error("WhatsApp media download failed", { reason: "invalid_input" });
    return { ok: false, error: "invalid_input" };
  }

  if (!accessToken) {
    logger.error("WhatsApp media download failed", { reason: "not_configured" });
    return { ok: false, error: "not_configured" };
  }

  const inboundMediaId = mediaId.trim();

  try {
    const metaResponse = await fetchFn(
      `https://graph.facebook.com/${apiVersion}/${inboundMediaId}`,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      }
    );

    if (!metaResponse.ok) {
      logger.error("WhatsApp media download failed", {
        reason: "api_error",
        status: metaResponse.status,
        step: "metadata",
      });
      return { ok: false, error: "api_error", status: metaResponse.status };
    }

    const meta = await metaResponse.json();
    if (!meta || typeof meta.url !== "string" || !meta.url) {
      logger.error("WhatsApp media download failed", { reason: "missing_url" });
      return { ok: false, error: "api_error" };
    }

    const fileResponse = await fetchFn(meta.url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });

    if (!fileResponse.ok) {
      logger.error("WhatsApp media download failed", {
        reason: "api_error",
        status: fileResponse.status,
        step: "file",
      });
      return { ok: false, error: "api_error", status: fileResponse.status };
    }

    const headerType =
      fileResponse.headers && typeof fileResponse.headers.get === "function"
        ? fileResponse.headers.get("content-type")
        : "";
    const rawMime = (meta.mime_type || headerType || "image/jpeg")
      .split(";")[0]
      .trim()
      .toLowerCase();
    const mimeType = normalizeImageMime(rawMime);

    if (!ALLOWED_IMAGE_TYPES.has(rawMime) && !ALLOWED_IMAGE_TYPES.has(mimeType)) {
      logger.error("WhatsApp media download failed", { reason: "unsupported_type" });
      return { ok: false, error: "unsupported_type" };
    }

    const buffer = Buffer.from(await fileResponse.arrayBuffer());
    if (buffer.length > MAX_IMAGE_BYTES) {
      logger.error("WhatsApp media download failed", { reason: "too_large" });
      return { ok: false, error: "too_large" };
    }

    logger.info("WhatsApp media downloaded", { mimeType, bytes: buffer.length });
    return {
      ok: true,
      mimeType,
      dataUrl: `data:${mimeType};base64,${buffer.toString("base64")}`,
    };
  } catch (error) {
    const reason = classifyWhatsAppSendError(error, error.status);
    logger.error("WhatsApp media download failed", { reason });
    return { ok: false, error: reason };
  }
}

function isRetryableSendResult(result) {
  if (!result || result.ok) {
    return false;
  }

  if (result.error === "timeout" || result.error === "rate_limit") {
    return true;
  }

  return Number(result.status) >= 500;
}

function classifyWhatsAppSendError(error, status) {
  const name = error && error.name ? error.name : "";
  const message = error && typeof error.message === "string" ? error.message : "";

  if (
    name === "TimeoutError" ||
    name === "AbortError" ||
    /timeout/i.test(message)
  ) {
    return "timeout";
  }

  if (status === 401 || status === 403) {
    return "auth";
  }

  if (status === 429) {
    return "rate_limit";
  }

  return "api_error";
}

async function sendTextMessage({
  to,
  body,
  fetchFn = fetch,
  accessToken = env.whatsappAccessToken,
  phoneNumberId = env.whatsappPhoneNumberId,
  apiVersion = env.whatsappApiVersion,
  checkQuality,
} = {}) {
  if (typeof to !== "string" || !to.trim() || typeof body !== "string" || !body.trim()) {
    logger.error("WhatsApp send failed", { reason: "invalid_input" });
    return { ok: false, error: "invalid_input" };
  }

  if (!accessToken || !phoneNumberId) {
    logger.error("WhatsApp send failed", { reason: "not_configured" });
    return { ok: false, error: "not_configured" };
  }

  const runQualityCheck = checkQuality ?? fetchFn === fetch;
  if (runQualityCheck) {
    const quality = await refreshQualityIfStale({
      accessToken,
      phoneNumberId,
      apiVersion,
    });
    if (!quality.sending) {
      const recipient = to.trim();
      logger.error("WhatsApp send paused", {
        reason: quality.pausedReason,
        qualityRating: quality.qualityRating,
        qualityColor: quality.qualityColor,
        customer: maskPhoneNumber(recipient),
      });
      return {
        ok: false,
        error: "quality_paused",
        qualityRating: quality.qualityCode,
        qualityColor: quality.qualityColor,
        pausedReason: quality.pausedReason,
      };
    }
  }

  const recipient = to.trim();
  const text = body.trim();
  const url = getMessagesUrl(apiVersion, phoneNumberId);

  async function postOnce(attempt) {
    logger.info(attempt === 1 ? "WhatsApp send started" : "WhatsApp send retry", {
      customer: maskPhoneNumber(recipient),
      attempt,
    });

    try {
      const response = await fetchFn(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: recipient,
          type: "text",
          text: {
            preview_url: false,
            body: text,
          },
        }),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });

      if (!response.ok) {
        const reason = classifyWhatsAppSendError(null, response.status);
        logger.error("WhatsApp send failed", {
          reason,
          status: response.status,
          attempt,
        });
        return { ok: false, error: reason, status: response.status };
      }

      const data = await response.json();
      const outboundId =
        data && data.messages && data.messages[0] && data.messages[0].id
          ? data.messages[0].id
          : null;

      logger.info("WhatsApp send completed", {
        customer: maskPhoneNumber(recipient),
        hasOutboundId: Boolean(outboundId),
        attempt,
      });

      return { ok: true, outboundId };
    } catch (error) {
      const reason = classifyWhatsAppSendError(error, error.status);
      logger.error("WhatsApp send failed", { reason, attempt });
      return { ok: false, error: reason };
    }
  }

  const first = await postOnce(1);
  if (first.ok || !isRetryableSendResult(first)) {
    return first;
  }

  return postOnce(2);
}

async function readGraphError(response) {
  try {
    const data = await response.json();
    const err = data && data.error ? data.error : {};
    return {
      graphCode: err.code || null,
      graphMessage:
        typeof err.message === "string" ? err.message.slice(0, 180) : null,
    };
  } catch (_error) {
    return {};
  }
}

async function postReadStatus({
  messageId,
  showTyping,
  fetchFn,
  accessToken,
  phoneNumberId,
  apiVersion,
}) {
  const url = getMessagesUrl(apiVersion, phoneNumberId);
  const payload = {
    messaging_product: "whatsapp",
    status: "read",
    message_id: messageId,
  };

  if (showTyping) {
    payload.typing_indicator = { type: "text" };
  }

  try {
    const response = await fetchFn(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });

    if (!response.ok) {
      const reason = classifyWhatsAppSendError(null, response.status);
      const graphError = await readGraphError(response);
      logger.error("WhatsApp read/typing failed", {
        reason,
        status: response.status,
        showTyping,
        ...graphError,
      });
      return { ok: false, error: reason, status: response.status, ...graphError };
    }

    logger.info(
      showTyping ? "WhatsApp read/typing shown" : "WhatsApp message marked read",
      { messageId }
    );
    return { ok: true, typing: showTyping };
  } catch (error) {
    const reason = classifyWhatsAppSendError(error, error.status);
    logger.error("WhatsApp read/typing failed", { reason, showTyping });
    return { ok: false, error: reason };
  }
}

async function markReadAndShowTyping({
  messageId,
  fetchFn = fetch,
  accessToken = env.whatsappAccessToken,
  phoneNumberId = env.whatsappPhoneNumberId,
  apiVersion = env.whatsappApiVersion,
} = {}) {
  if (typeof messageId !== "string" || !messageId.trim()) {
    logger.error("WhatsApp read/typing failed", { reason: "invalid_input" });
    return { ok: false, error: "invalid_input" };
  }

  if (!accessToken || !phoneNumberId) {
    logger.error("WhatsApp read/typing failed", { reason: "not_configured" });
    return { ok: false, error: "not_configured" };
  }

  const inboundId = messageId.trim();
  const withTyping = await postReadStatus({
    messageId: inboundId,
    showTyping: true,
    fetchFn,
    accessToken,
    phoneNumberId,
    apiVersion,
  });

  if (withTyping.ok || withTyping.status !== 400) {
    return withTyping;
  }

  return postReadStatus({
    messageId: inboundId,
    showTyping: false,
    fetchFn,
    accessToken,
    phoneNumberId,
    apiVersion,
  });
}

function readWebhookSignals(payload) {
  const deliveries = [];
  const templateUpdates = [];
  const entries = payload && Array.isArray(payload.entry) ? payload.entry : [];
  for (const entry of entries) {
    const changes = entry && Array.isArray(entry.changes) ? entry.changes : [];
    for (const change of changes) {
      if (!change || !change.value) {
        continue;
      }
      if (change.field === "message_template_status_update") {
        templateUpdates.push({
          name: change.value.message_template_name || null,
          language: change.value.message_template_language || null,
          event: change.value.event || null,
          reason: change.value.reason || null,
        });
      }
      const statuses = Array.isArray(change.value.statuses) ? change.value.statuses : [];
      for (const status of statuses) {
        if (!status || !status.id || !status.status) {
          continue;
        }
        deliveries.push({
          id: status.id,
          status: status.status,
          timestamp: status.timestamp || null,
          recipient: status.recipient_id || null,
        });
      }
    }
  }
  return { deliveries, templateUpdates };
}

async function sendCloudPayload({
  payload,
  fetchFn = fetch,
  accessToken = env.whatsappAccessToken,
  phoneNumberId = env.whatsappPhoneNumberId,
  apiVersion = env.whatsappApiVersion,
  logLabel = "WhatsApp send",
} = {}) {
  if (!accessToken || !phoneNumberId) {
    return { ok: false, error: "not_configured" };
  }
  const url = getMessagesUrl(apiVersion, phoneNumberId);
  async function postOnce(attempt) {
    try {
      const response = await fetchFn(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
      if (!response.ok) {
        const reason = classifyWhatsAppSendError(null, response.status);
        logger.error(`${logLabel} failed`, { reason, status: response.status, attempt });
        return { ok: false, error: reason, status: response.status };
      }
      const data = await response.json();
      const outboundId =
        data && data.messages && data.messages[0] && data.messages[0].id
          ? data.messages[0].id
          : null;
      return { ok: true, outboundId };
    } catch (error) {
      const reason = classifyWhatsAppSendError(error, error.status);
      logger.error(`${logLabel} failed`, { reason, attempt });
      return { ok: false, error: reason };
    }
  }
  const first = await postOnce(1);
  if (first.ok || !isRetryableSendResult(first)) {
    return first;
  }
  return postOnce(2);
}

function satisfactionListPayload(to) {
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to,
    type: "interactive",
    interactive: {
      type: "list",
      body: {
        text: "How would you rate that conversation with Ishyiga support?",
      },
      action: {
        button: "Rate",
        sections: [
          {
            title: "Score",
            rows: [
              { id: "rating_1", title: "1 Very Poor" },
              { id: "rating_2", title: "2 Poor" },
              { id: "rating_3", title: "3 Okay" },
              { id: "rating_4", title: "4 Good" },
              { id: "rating_5", title: "5 Excellent" },
            ],
          },
        ],
      },
    },
  };
}

function satisfactionTemplatePayload(to, name, language) {
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to,
    type: "template",
    template: {
      name,
      language: { code: language },
    },
  };
}

function authenticationTemplatePayload(to, name, language, code) {
  const otp = String(code || "");
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to,
    type: "template",
    template: {
      name,
      language: { code: language },
      components: [
        {
          type: "body",
          parameters: [{ type: "text", text: otp }],
        },
        {
          type: "button",
          sub_type: "url",
          index: "0",
          parameters: [{ type: "text", text: otp }],
        },
      ],
    },
  };
}

async function sendSatisfactionList(options) {
  return sendCloudPayload({
    ...options,
    payload: satisfactionListPayload(options.to),
    logLabel: "WhatsApp satisfaction list",
  });
}

async function sendSatisfactionTemplate(options) {
  return sendCloudPayload({
    ...options,
    payload: satisfactionTemplatePayload(
      options.to,
      options.name,
      options.language
    ),
    logLabel: "WhatsApp satisfaction template",
  });
}

async function sendAuthenticationTemplate(options) {
  return sendCloudPayload({
    ...options,
    payload: authenticationTemplatePayload(
      options.to,
      options.name,
      options.language,
      options.code
    ),
    logLabel: "WhatsApp authentication template",
  });
}

function logProcessedEvents(events) {
  for (const event of events) {
    logger.info("WhatsApp message received", {
      messageId: event.messageId,
      messageType: event.messageType,
      kind: event.kind,
      customer: maskPhoneNumber(event.customerNumber),
      hasName: Boolean(event.customerName),
    });
  }
}

function getVerifyToken() {
  return env.whatsappVerifyToken;
}

function getAppSecret() {
  return env.whatsappAppSecret;
}

module.exports = {
  verifyWebhook,
  isValidSignature,
  processIncomingMessage,
  extractInboundContent,
  downloadWhatsAppMedia,
  sendTextMessage,
  markReadAndShowTyping,
  classifyWhatsAppSendError,
  isRetryableSendResult,
  logProcessedEvents,
  maskPhoneNumber,
  getVerifyToken,
  getAppSecret,
  SEND_TIMEOUT_MS,
  MAX_IMAGE_BYTES,
  isOwnBusinessMessage,
  isStaleInbound,
  extractRating,
  readWebhookSignals,
  sendCloudPayload,
  sendSatisfactionList,
  sendSatisfactionTemplate,
  sendAuthenticationTemplate,
  satisfactionListPayload,
  satisfactionTemplatePayload,
  authenticationTemplatePayload,
};
