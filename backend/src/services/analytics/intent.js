const { boundsFromCivilDates, parseCivilDate, resolveNamedRange } = require("./time");

const REPORT_WORD = /\b(report|reports|analytics|pptx|statistics|stats)\b/i;

function looksLikeReportRequest(text) {
  return REPORT_WORD.test(String(text || ""));
}

function reportTypeFromText(text) {
  const normalized = String(text || "").toLowerCase();
  if (/\bfaqs?\b|\bquestions?\b/.test(normalized)) return "faqs";
  if (/\bsatisfaction\b|\brating\b/.test(normalized)) return "satisfaction";
  if (/\bdeveloper\b|\bgithub\b|\bcommit\b/.test(normalized)) return "developers";
  if (/\bcustomer\b/.test(normalized)) return "customers";
  if (/\bactivity\b|\bbusiest\b/.test(normalized)) return "activity";
  if (/\bsystem\b|\berror\b/.test(normalized)) return "system";
  return "overview";
}

function explicitDates(text) {
  return [...String(text || "").matchAll(/\b(\d{4}-\d{2}-\d{2})\b/g)].map((match) =>
    parseCivilDate(match[1])
  );
}

function interpretReportRequest(text, now = new Date()) {
  if (!looksLikeReportRequest(text)) {
    return { looksLikeReport: false };
  }

  const type = reportTypeFromText(text);
  const dates = explicitDates(text).filter(Boolean);
  let bounds = null;

  if (dates.length === 1) {
    bounds = boundsFromCivilDates(dates[0], dates[0]);
  } else if (dates.length === 2) {
    bounds = boundsFromCivilDates(dates[0], dates[1]);
  } else if (dates.length > 2) {
    return {
      looksLikeReport: true,
      needsClarification: true,
      clarification:
        "Send one date, or a start and an end, such as 2026-11-01 to 2026-11-24.",
    };
  } else {
    bounds = resolveNamedRange(text, now);
  }

  if (!bounds) {
    return {
      looksLikeReport: true,
      needsClarification: true,
      clarification:
        "Which dates should the report cover? For example: yesterday, this month, or 2026-11-01 to 2026-11-24.",
    };
  }

  if (!bounds.ok) {
    const clarification =
      bounds.error === "range_too_long"
        ? "That range is longer than 366 days. Send a shorter start and end date."
        : "Those dates are not valid. Use a start date and an end date, and include the whole end day.";
    return { looksLikeReport: true, needsClarification: true, clarification };
  }

  return {
    looksLikeReport: true,
    needsClarification: false,
    type,
    bounds,
  };
}

function isExplicitClose(text) {
  const cleaned = String(text || "")
    .trim()
    .toLowerCase()
    .replace(/[.!\s]+$/g, "")
    .replace(/\s+/g, " ");
  if (!cleaned || cleaned.includes("?") || cleaned.length > 40) {
    return false;
  }
  return [
    "thanks",
    "thank you",
    "thanks a lot",
    "bye",
    "goodbye",
    "that's all",
    "that is all",
    "no more questions",
    "murakoze",
    "murakoze cyane",
  ].includes(cleaned);
}

module.exports = {
  looksLikeReportRequest,
  interpretReportRequest,
  isExplicitClose,
  reportTypeFromText,
};
