const { env } = require("../config/env");
const { logger } = require("../utils/logger");

const QUALITY_TIMEOUT_MS = 20_000;
const ERROR_COOLDOWN_MS = 15_000;
const WEBHOOK_HOLD_MS = 15 * 60 * 1000;
const BANNED_GRAPH_CODE = 141014;
const QUALITY_FIELDS = [
  "quality_rating",
  "quality_score",
  "status",
  "display_phone_number",
  "verified_name",
  "messaging_limit_tier",
  "name_status",
  "health_status",
].join(",");

const BLOCKING_PHONE_STATUSES = new Set([
  "FLAGGED",
  "BANNED",
  "RESTRICTED",
  "RATE_LIMITED",
]);

const RATING_DISPLAY = {
  GREEN: { label: "High", color: "green" },
  YELLOW: { label: "Medium", color: "yellow" },
  RED: { label: "Low", color: "red" },
};

const RATING_ALIASES = {
  GREEN: "GREEN",
  HIGH: "GREEN",
  YELLOW: "YELLOW",
  MEDIUM: "YELLOW",
  RED: "RED",
  LOW: "RED",
};

const WARNING_REASONS = new Set([
  "yellow",
  "limited",
  "violation",
  "flagged",
  "scheduled_disable",
]);

const STOPPED_REASONS = new Set([
  "red",
  "banned",
  "restricted",
  "rate_limited",
]);

function emptyState() {
  return {
    rating: null,
    phoneStatus: null,
    displayPhoneNumber: null,
    verifiedName: null,
    messagingLimitTier: null,
    nameStatus: null,
    flagged: false,
    health: "",
    banState: null,
    banDate: null,
    healthErrors: [],
    alertDescription: "",
    webhookHoldUntil: 0,
    checkedAt: 0,
    error: null,
    errorAt: 0,
    source: null,
  };
}

let state = emptyState();
let lastLoggedKey = "";
let lastAlertKey = "";
let timer = null;

function upper(value) {
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}

function clip(value) {
  if (typeof value !== "string") {
    return "";
  }
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > 180 ? `${text.slice(0, 177)}...` : text;
}

function normalizeRating(value) {
  if (value && typeof value === "object") {
    return normalizeRating(value.score || value.rating);
  }
  const rating = RATING_ALIASES[upper(value)] || "";
  if (rating) {
    return rating;
  }
  const raw = upper(value);
  if (raw === "UNKNOWN" || raw === "NA") {
    return raw;
  }
  return "";
}

function readHealth(data) {
  const health = data && data.health_status;
  if (!health || typeof health !== "object") {
    return { canSend: "", errors: [] };
  }

  let canSend = upper(health.can_send_message);
  const errors = [];
  const entities = Array.isArray(health.entities) ? health.entities : [];
  for (const entity of entities) {
    if (!entity || typeof entity !== "object") {
      continue;
    }
    const entitySend = upper(entity.can_send_message);
    if (entitySend === "BLOCKED") {
      canSend = "BLOCKED";
    } else if (entitySend === "LIMITED" && canSend !== "BLOCKED") {
      canSend = "LIMITED";
    } else if (!canSend && entitySend) {
      canSend = entitySend;
    }
    const list = Array.isArray(entity.errors) ? entity.errors : [];
    for (const error of list) {
      if (!error || typeof error !== "object") {
        continue;
      }
      errors.push({
        code: Number(error.error_code) || 0,
        description: clip(error.error_description),
      });
    }
  }

  return { canSend, errors: errors.slice(0, 4) };
}

function graphErrorCode(body) {
  const error = body && body.error;
  if (!error || typeof error !== "object") {
    return 0;
  }
  return Number(error.code) || Number(error.error_subcode) || 0;
}

function decide(snapshot) {
  const banState = upper(snapshot.banState);
  const health = upper(snapshot.health);
  const phoneStatus = upper(snapshot.phoneStatus);

  if (banState === "SCHEDULE_FOR_DISABLE") {
    return { allowed: false, reason: "scheduled_disable" };
  }
  if (banState === "DISABLE" || phoneStatus === "BANNED" || health === "BLOCKED") {
    return { allowed: false, reason: "banned" };
  }

  const rating = upper(snapshot.rating);
  if (rating === "RED") {
    return { allowed: false, reason: "red" };
  }
  if (rating === "YELLOW") {
    return { allowed: false, reason: "yellow" };
  }

  if (
    banState === "RESTRICTED" ||
    banState === "VIOLATION" ||
    banState === "ALERT"
  ) {
    return {
      allowed: false,
      reason: banState === "VIOLATION" ? "violation" : "limited",
    };
  }

  if (snapshot.flagged || phoneStatus === "FLAGGED") {
    return { allowed: false, reason: "flagged" };
  }
  if (phoneStatus === "RESTRICTED") {
    return { allowed: false, reason: "restricted" };
  }
  if (phoneStatus === "RATE_LIMITED") {
    return { allowed: false, reason: "rate_limited" };
  }

  return { allowed: true, reason: null };
}

function getQualityReport() {
  const decision = decide(state);
  const display = RATING_DISPLAY[upper(state.rating)] || {
    label: "Unknown",
    color: "unknown",
  };
  let qualityColor = display.color;
  if (WARNING_REASONS.has(decision.reason)) {
    qualityColor = "yellow";
  } else if (STOPPED_REASONS.has(decision.reason)) {
    qualityColor = "red";
  }

  return {
    phoneNumber: state.displayPhoneNumber,
    name: state.verifiedName,
    status: state.phoneStatus,
    qualityRating: display.label,
    qualityColor,
    qualityCode: state.rating,
    sending: decision.allowed,
    pausedReason: decision.reason,
    health: state.health || null,
    banState: state.banState,
    banDate: state.banDate,
    alertDescription: state.alertDescription || null,
    messagingLimitTier: state.messagingLimitTier,
    checkedAt: state.checkedAt ? new Date(state.checkedAt).toISOString() : null,
    checked: Boolean(state.checkedAt),
    error: state.error,
    source: state.source,
    alertConfigured: Boolean(env.whatsappQualityAlertTo),
  };
}

function alertIdentity(report) {
  return [report.pausedReason, report.qualityCode, report.banState || "", report.health || ""].join(
    "|"
  );
}

function alertBody(report) {
  const phone = report.phoneNumber || "the Ishyiga WhatsApp number";
  const detail = report.alertDescription || "";
  let lead;
  if (report.pausedReason === "scheduled_disable") {
    const when = report.banDate ? ` on ${report.banDate}` : "";
    lead = `Meta scheduled the Ishyiga WhatsApp account to be disabled${when}.`;
  } else if (report.pausedReason === "yellow") {
    lead = `Quality on ${phone} changed to Medium (yellow).`;
  } else if (report.pausedReason === "red") {
    lead = `Quality on ${phone} changed to Low (red).`;
  } else if (report.pausedReason === "limited") {
    lead = `${phone} is limited. This is the warning before a ban.`;
  } else if (report.pausedReason === "banned") {
    lead = `${phone} is blocked. Meta may already be banning the account.`;
  } else if (report.pausedReason === "violation") {
    lead = "Meta reported a policy violation on the Ishyiga WhatsApp account.";
  } else {
    lead = `Sending is paused (${report.pausedReason || "quality"}).`;
  }

  const extra = detail ? ` ${detail}` : "";
  return `Ishyiga WhatsApp warning: ${lead}${extra} Sending to customers is paused. Open WhatsApp Manager and check account quality before the number is banned.`;
}

async function defaultNotify(report) {
  const to = env.whatsappQualityAlertTo;
  if (!to) {
    logger.error("WhatsApp quality alert not sent", {
      reason: "alert_number_missing",
      pausedReason: report.pausedReason,
      qualityColor: report.qualityColor,
      phoneNumber: report.phoneNumber,
    });
    return { ok: false, error: "not_configured" };
  }

  const { sendTextMessage } = require("./whatsappService");
  const sent = await sendTextMessage({
    to,
    body: alertBody(report),
    checkQuality: false,
  });
  if (!sent.ok) {
    logger.error("WhatsApp quality alert not sent", {
      reason: sent.error,
      pausedReason: report.pausedReason,
      to: `****${to.slice(-4)}`,
    });
  } else {
    logger.info("WhatsApp quality alert sent", {
      pausedReason: report.pausedReason,
      qualityColor: report.qualityColor,
      to: `****${to.slice(-4)}`,
    });
  }
  return sent;
}

function deliverAlert(notifyFn, report) {
  try {
    const result = notifyFn(report);
    if (result && typeof result.then === "function") {
      result.then(
        (sent) => {
          if (sent && sent.ok === false && sent.error !== "not_configured") {
            lastAlertKey = "";
          }
        },
        () => {
          lastAlertKey = "";
        }
      );
    }
  } catch (_error) {
    lastAlertKey = "";
    logger.error("WhatsApp quality alert failed", {
      pausedReason: report.pausedReason,
    });
  }
}

function logTransition() {
  const report = getQualityReport();
  const key = [
    report.sending,
    report.qualityCode,
    report.status,
    report.pausedReason,
    report.error,
  ].join("|");

  if (key === lastLoggedKey) {
    return report;
  }

  lastLoggedKey = key;
  const details = {
    phoneNumber: report.phoneNumber,
    name: report.name,
    status: report.status,
    qualityRating: report.qualityRating,
    qualityColor: report.qualityColor,
    sending: report.sending,
    pausedReason: report.pausedReason,
    health: report.health,
    banState: report.banState,
    error: report.error,
  };

  if (report.sending) {
    logger.info("WhatsApp quality allows sending", details);
  } else {
    logger.error("WhatsApp quality paused sending", details);
  }

  return report;
}

function commit(partial, options = {}) {
  const previous = getQualityReport();
  state = { ...state, ...partial };
  const report = logTransition();
  const identity = alertIdentity(report);
  const becameWorse =
    !report.sending &&
    (previous.sending || previous.pausedReason !== report.pausedReason);
  if (becameWorse && identity !== lastAlertKey) {
    lastAlertKey = identity;
    deliverAlert(options.notifyFn || defaultNotify, report);
  }
  if (report.sending) {
    lastAlertKey = "";
  }
  return report;
}

function qualityUrl(apiVersion, phoneNumberId) {
  const params = new URLSearchParams({ fields: QUALITY_FIELDS });
  return `https://graph.facebook.com/${apiVersion}/${phoneNumberId}?${params.toString()}`;
}

function profileFromGraph(data) {
  return {
    displayPhoneNumber:
      (data && data.display_phone_number) || state.displayPhoneNumber,
    verifiedName: (data && data.verified_name) || state.verifiedName,
    messagingLimitTier:
      (data && data.messaging_limit_tier) || state.messagingLimitTier,
    nameStatus: (data && data.name_status) || state.nameStatus,
  };
}

function graphLooksBlocking(rating, phoneStatus, health) {
  return (
    rating === "YELLOW" ||
    rating === "RED" ||
    health.canSend === "LIMITED" ||
    health.canSend === "BLOCKED" ||
    BLOCKING_PHONE_STATUSES.has(phoneStatus)
  );
}

async function refreshQuality({
  fetchFn = fetch,
  accessToken = env.whatsappAccessToken,
  phoneNumberId = env.whatsappPhoneNumberId,
  apiVersion = env.whatsappApiVersion,
  now = Date.now(),
  notifyFn,
} = {}) {
  if (!accessToken || !phoneNumberId) {
    state.error = "not_configured";
    state.errorAt = now;
    return getQualityReport();
  }

  try {
    const response = await fetchFn(qualityUrl(apiVersion, phoneNumberId), {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      signal: AbortSignal.timeout(QUALITY_TIMEOUT_MS),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (graphErrorCode(data) === BANNED_GRAPH_CODE) {
        return commit(
          {
            health: "BLOCKED",
            phoneStatus: "BANNED",
            error: "banned",
            errorAt: now,
            checkedAt: now,
            source: "graph",
            webhookHoldUntil: 0,
          },
          { notifyFn }
        );
      }

      state.error = response.status === 401 || response.status === 403 ? "auth" : "api_error";
      state.errorAt = now;
      logger.error("WhatsApp quality check failed", {
        reason: state.error,
        status: response.status,
      });
      return getQualityReport();
    }

    const rating =
      normalizeRating(data && data.quality_rating) ||
      normalizeRating(data && data.quality_score);
    const phoneStatus = upper(data && data.status);
    const health = readHealth(data);
    const blocking = graphLooksBlocking(rating, phoneStatus, health);

    if (state.webhookHoldUntil && now < state.webhookHoldUntil && !blocking) {
      return commit(
        {
          ...profileFromGraph(data),
          checkedAt: now,
          error: null,
          errorAt: 0,
          source: "graph",
        },
        { notifyFn }
      );
    }

    const next = {
      ...profileFromGraph(data),
      rating: rating || state.rating,
      phoneStatus: phoneStatus || state.phoneStatus,
      checkedAt: now,
      error: null,
      errorAt: 0,
      source: "graph",
    };

    if (health.canSend) {
      next.health = health.canSend;
      next.healthErrors = health.errors;
      const text = health.errors
        .map((error) => error.description)
        .filter(Boolean)
        .join(" ");
      if (text) {
        next.alertDescription = text;
      }
    }

    if (
      rating === "GREEN" &&
      phoneStatus &&
      !BLOCKING_PHONE_STATUSES.has(phoneStatus) &&
      health.canSend !== "LIMITED" &&
      health.canSend !== "BLOCKED"
    ) {
      next.flagged = false;
      next.banState = null;
      next.banDate = null;
      next.alertDescription = "";
      next.webhookHoldUntil = 0;
      if (!health.canSend) {
        next.health = "";
      }
    }

    return commit(next, { notifyFn });
  } catch (_error) {
    state.error = "unavailable";
    state.errorAt = now;
    logger.error("WhatsApp quality check failed", { reason: "unavailable" });
    return getQualityReport();
  }
}

async function refreshQualityIfStale({
  pollMs = env.whatsappQualityPollMs,
  now = Date.now(),
  ...options
} = {}) {
  const fresh = state.checkedAt && now - state.checkedAt < pollMs;
  const cooling = state.errorAt && now - state.errorAt < Math.min(pollMs, ERROR_COOLDOWN_MS);
  if (fresh || cooling) {
    return getQualityReport();
  }
  return refreshQuality({ ...options, now });
}

function messagingRestriction(types) {
  if (types.length === 0) {
    return true;
  }
  return types.some(
    (type) =>
      type.includes("MESSAGING") ||
      type.includes("MESSAGE") ||
      type.includes("INTEGRITY") ||
      type.includes("BAN")
  );
}

function applyPhoneQualityUpdate(value, options) {
  const eventName = value.event || null;
  const event = upper(value.event);
  const rating = normalizeRating(value.current_quality || value.quality_rating);
  const next = {
    displayPhoneNumber: value.display_phone_number || state.displayPhoneNumber,
    messagingLimitTier: value.current_limit || state.messagingLimitTier,
    source: "webhook",
    error: null,
    errorAt: 0,
  };
  let needsPoll = false;

  if (rating) {
    next.rating = rating;
  }

  if (event === "FLAGGED") {
    next.flagged = true;
    if (state.rating !== "RED" && rating !== "RED") {
      next.rating = rating || "YELLOW";
    }
    next.checkedAt = Date.now();
  } else if (event === "UNFLAGGED") {
    next.flagged = false;
    next.checkedAt = 0;
    needsPoll = true;
  } else if (rating) {
    next.checkedAt = Date.now();
  } else if (event) {
    next.checkedAt = 0;
    needsPoll = true;
  } else {
    return { updated: false, needsPoll: false, event: eventName };
  }

  commit(next, options);
  return { updated: true, needsPoll, event: eventName };
}

function applyAccountUpdate(value, options) {
  const event = upper(value.event);
  const banState = upper(value.ban_info && value.ban_info.waba_ban_state);
  const banDate =
    value.ban_info && typeof value.ban_info.waba_ban_date === "string"
      ? value.ban_info.waba_ban_date
      : null;

  if (event === "DISABLED_UPDATE" && (banState === "DISABLE" || banState === "SCHEDULE_FOR_DISABLE")) {
    commit(
      {
        banState,
        banDate,
        health: banState === "DISABLE" ? "BLOCKED" : "LIMITED",
        phoneStatus: banState === "DISABLE" ? "BANNED" : state.phoneStatus,
        webhookHoldUntil: Date.now() + WEBHOOK_HOLD_MS,
        checkedAt: Date.now(),
        source: "webhook",
        error: null,
        errorAt: 0,
      },
      options
    );
    return true;
  }

  if (event === "DISABLED_UPDATE" && banState === "REINSTATE") {
    commit(
      {
        banState: null,
        banDate: null,
        health: "",
        alertDescription: "",
        healthErrors: [],
        webhookHoldUntil: 0,
        checkedAt: 0,
        source: "webhook",
        error: null,
        errorAt: 0,
      },
      options
    );
    return true;
  }

  if (event === "ACCOUNT_VIOLATION") {
    const violation = upper(value.violation_info && value.violation_info.violation_type);
    commit(
      {
        banState: "VIOLATION",
        health: "LIMITED",
        alertDescription: violation ? `Violation: ${violation}` : "Meta reported an account violation.",
        webhookHoldUntil: Date.now() + WEBHOOK_HOLD_MS,
        checkedAt: Date.now(),
        source: "webhook",
        error: null,
        errorAt: 0,
      },
      options
    );
    return true;
  }

  if (event === "ACCOUNT_RESTRICTION") {
    const infos = Array.isArray(value.restriction_info) ? value.restriction_info : [];
    const types = infos.map((info) => upper(info && info.restriction_type)).filter(Boolean);
    if (!messagingRestriction(types)) {
      logger.info("WhatsApp account restriction ignored", { types });
      return false;
    }
    commit(
      {
        banState: "RESTRICTED",
        health: "LIMITED",
        alertDescription: types.length ? `Restriction: ${types.join(", ")}` : "Account restriction",
        webhookHoldUntil: Date.now() + WEBHOOK_HOLD_MS,
        checkedAt: Date.now(),
        source: "webhook",
        error: null,
        errorAt: 0,
      },
      options
    );
    return true;
  }

  return false;
}

function alertIsDangerous(value) {
  const haystack = `${upper(value.alert_type)} ${upper(value.alert_description)}`;
  return /QUALITY|RESTRICT|DISABLE|BAN|VIOLAT|FLAG|BLOCK|INTEGRITY|PAYMENT|SPAM/.test(haystack);
}

function applyAccountAlert(value, options) {
  const severity = upper(value.alert_severity);
  const status = upper(value.alert_status);
  if (status === "NONE" || (severity !== "WARNING" && severity !== "CRITICAL")) {
    return false;
  }
  if (!alertIsDangerous(value)) {
    logger.info("WhatsApp account alert ignored", {
      alertType: value.alert_type || null,
      severity,
    });
    return false;
  }

  commit(
    {
      health: severity === "CRITICAL" ? "BLOCKED" : "LIMITED",
      banState: state.banState || "ALERT",
      alertDescription: clip(value.alert_description),
      webhookHoldUntil: Date.now() + WEBHOOK_HOLD_MS,
      checkedAt: Date.now(),
      source: "webhook",
      error: null,
      errorAt: 0,
    },
    options
  );
  return true;
}

function ingestQualityWebhook(payload, options = {}) {
  if (!payload || payload.object !== "whatsapp_business_account" || !Array.isArray(payload.entry)) {
    return { updated: false, needsPoll: false, ...getQualityReport() };
  }

  let updated = false;
  let needsPoll = false;
  let eventName = null;

  for (const entry of payload.entry) {
    const changes = entry && Array.isArray(entry.changes) ? entry.changes : [];
    for (const change of changes) {
      if (!change || !change.value) {
        continue;
      }
      eventName = change.value.event || eventName;

      if (change.field === "phone_number_quality_update") {
        const applied = applyPhoneQualityUpdate(change.value, options);
        updated = updated || applied.updated;
        needsPoll = needsPoll || applied.needsPoll;
        eventName = applied.event || eventName;
      } else if (change.field === "account_update") {
        updated = applyAccountUpdate(change.value, options) || updated;
      } else if (change.field === "account_alerts") {
        updated = applyAccountAlert(change.value, options) || updated;
      }
    }
  }

  return { updated, needsPoll, event: eventName, ...getQualityReport() };
}

function startQualityMonitor() {
  if (timer) {
    return;
  }

  if (!env.whatsappAccessToken || !env.whatsappPhoneNumberId) {
    logger.warn("WhatsApp quality monitor skipped", { reason: "not_configured" });
    return;
  }

  const pollMs = env.whatsappQualityPollMs;
  const tick = () => {
    refreshQuality().catch(() => {});
  };

  tick();
  timer = setInterval(tick, pollMs);
  if (typeof timer.unref === "function") {
    timer.unref();
  }
  logger.info("WhatsApp quality monitor started", { pollMs });
}

function stopQualityMonitor() {
  if (timer) {
    clearInterval(timer);
  }
  timer = null;
}

function resetQualityState() {
  state = emptyState();
  lastLoggedKey = "";
  lastAlertKey = "";
}

module.exports = {
  refreshQuality,
  refreshQualityIfStale,
  getQualityReport,
  ingestQualityWebhook,
  startQualityMonitor,
  stopQualityMonitor,
  resetQualityState,
  decide,
  alertBody,
  BLOCKING_PHONE_STATUSES,
};
