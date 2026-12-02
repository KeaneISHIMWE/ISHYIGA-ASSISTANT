function redactPersonalData(value) {
  return String(value || "")
    .replace(/(?:\+?250|0)?7\d{8}/g, "[number]")
    .replace(/\b\d{6,}\b/g, "[number]")
    .replace(/\s+/g, " ")
    .trim();
}

function contentHash(value) {
  const crypto = require("crypto");
  return crypto.createHash("sha256").update(redactPersonalData(value).toLowerCase()).digest("hex");
}

module.exports = {
  redactPersonalData,
  contentHash,
};
