const { toCanonicalWhatsappDigits } = require("../contactRules");

const DEFAULT_NUMBERS = ["250792431896", "250784460563", "250788880066"];

function authorizedNumbers() {
  const configured = process.env.ANALYTICS_AUTHORIZED_NUMBERS;
  const source =
    configured && configured.trim() ? configured : DEFAULT_NUMBERS.join(",");
  const numbers = source
    .split(/[\s,]+/)
    .map((item) => toCanonicalWhatsappDigits(item))
    .filter(Boolean);
  return [...new Set(numbers)];
}

function isAuthorizedNumber(value) {
  const digits = toCanonicalWhatsappDigits(value);
  return Boolean(digits) && authorizedNumbers().includes(digits);
}

module.exports = {
  DEFAULT_NUMBERS,
  authorizedNumbers,
  isAuthorizedNumber,
};
