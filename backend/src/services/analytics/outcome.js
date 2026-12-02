function confidenceMinimum() {
  const parsed = Number(process.env.OUTCOME_CONFIDENCE_MIN || "0.75");
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : 0.75;
}

function applyConfidence(parsed, minimum = confidenceMinimum()) {
  const confidence = Number(parsed && parsed.confidence);
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
    return null;
  }
  const raw = String(parsed && parsed.outcome ? parsed.outcome : "").toLowerCase();
  const allowed = ["resolved", "unresolved", "escalated"];
  if (!allowed.includes(raw) || confidence < minimum) {
    return { outcome: "unknown", confidence };
  }
  return { outcome: raw, confidence };
}

function outcomePrompt(lines) {
  return [
    "Classify the support conversation. Use only these messages.",
    "Return JSON: {\"outcome\":\"resolved|unresolved|escalated\",\"confidence\":0.0}",
    "confidence is your own rating from 0 to 1. Do not include phone numbers or names.",
    lines.join("\n"),
  ].join("\n");
}

module.exports = {
  confidenceMinimum,
  applyConfidence,
  outcomePrompt,
};
