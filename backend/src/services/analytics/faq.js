const { redactPersonalData, contentHash } = require("./redact");

function clusterPrompt(existingLabels, questions) {
  return [
    "Group these support questions. Questions are already redacted.",
    "Reuse an existing label when the meaning matches. Otherwise use a short new label.",
    "Do not add phone numbers, names, account numbers, or any other personal data.",
    "Return JSON only: {\"groups\":[{\"label\":\"...\",\"hashes\":[\"...\"]}]}",
    `Existing labels: ${existingLabels.length ? existingLabels.join(", ") : "none"}`,
    "Questions:",
    questions.map((item) => `${item.hash} ${item.text}`).join("\n"),
  ].join("\n");
}

function parseClusters(parsed, allowedHashes) {
  const groups = parsed && Array.isArray(parsed.groups) ? parsed.groups : [];
  const allowed = new Set(allowedHashes);
  const assignments = [];
  for (const group of groups) {
    const label = redactPersonalData(group && group.label).slice(0, 120);
    const hashes = Array.isArray(group && group.hashes) ? group.hashes : [];
    if (!label) {
      continue;
    }
    for (const hash of hashes) {
      if (allowed.has(hash)) {
        assignments.push({ label, hash });
        allowed.delete(hash);
      }
    }
  }
  return assignments;
}

module.exports = {
  clusterPrompt,
  parseClusters,
  contentHash,
  redactPersonalData,
};
