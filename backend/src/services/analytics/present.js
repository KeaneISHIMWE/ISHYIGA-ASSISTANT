const { toCanonicalWhatsappDigits } = require("../contactRules");

function textOrMissing(value) {
  if (value === null || value === undefined) {
    return "Not recorded";
  }
  const text = String(value).trim();
  return text ? text : "Not recorded";
}

function countOrZero(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function satisfactionPercent(positive, total) {
  const ratings = countOrZero(total);
  if (ratings <= 0) {
    return "Not recorded";
  }
  return Math.round((countOrZero(positive) / ratings) * 1000) / 10;
}

function maskWhatsappNumber(value) {
  const digits = toCanonicalWhatsappDigits(value);
  if (!digits || digits.length < 8) {
    return "Not recorded";
  }
  const national = digits.startsWith("250") ? digits.slice(3) : digits;
  if (national.length < 6) {
    return "Not recorded";
  }
  const country = digits.startsWith("250") ? "+250" : `+${digits.slice(0, digits.length - national.length)}`;
  return `${country} ${national.slice(0, 2)}•••${national.slice(-4)}`;
}

module.exports = {
  textOrMissing,
  countOrZero,
  satisfactionPercent,
  maskWhatsappNumber,
};
