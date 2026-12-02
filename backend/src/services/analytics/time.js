const KIGALI_OFFSET_MS = 2 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_INCLUSIVE_DAYS = 366;

function kigaliDate(instant) {
  const date = instant instanceof Date ? instant : new Date(instant);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return new Date(date.getTime() + KIGALI_OFFSET_MS).toISOString().slice(0, 10);
}

function parseCivilDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || "").trim());
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  return `${match[1]}-${match[2]}-${match[3]}`;
}

function startOfKigaliDayUtc(civilDate) {
  const [year, month, day] = civilDate.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day) - KIGALI_OFFSET_MS);
}

function addDays(civilDate, days) {
  const [year, month, day] = civilDate.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + days));
  return next.toISOString().slice(0, 10);
}

function inclusiveDays(startDate, endDate) {
  const start = startOfKigaliDayUtc(startDate).getTime();
  const end = startOfKigaliDayUtc(endDate).getTime();
  return Math.round((end - start) / DAY_MS) + 1;
}

function boundsFromCivilDates(startDate, endDate) {
  const start = parseCivilDate(startDate);
  const end = parseCivilDate(endDate);
  if (!start || !end) {
    return { ok: false, error: "invalid_date" };
  }
  if (end < start) {
    return { ok: false, error: "end_before_start" };
  }
  const days = inclusiveDays(start, end);
  if (days > MAX_INCLUSIVE_DAYS) {
    return { ok: false, error: "range_too_long", days };
  }
  return {
    ok: true,
    startDate: start,
    endDate: end,
    days,
    startUtc: startOfKigaliDayUtc(start).toISOString(),
    endUtc: startOfKigaliDayUtc(addDays(end, 1)).toISOString(),
  };
}

function monthBounds(civilDate) {
  const [year, month] = civilDate.split("-").map(Number);
  const start = `${civilDate.slice(0, 7)}-01`;
  const end = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  return boundsFromCivilDates(start, end);
}

function previousMonthBounds(civilDate) {
  const [year, month] = civilDate.split("-").map(Number);
  const last = new Date(Date.UTC(year, month - 1, 0));
  return monthBounds(last.toISOString().slice(0, 10));
}

function weekBounds(civilDate) {
  const [year, month, day] = civilDate.split("-").map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const mondayOffset = weekday === 0 ? -6 : 1 - weekday;
  const start = addDays(civilDate, mondayOffset);
  return boundsFromCivilDates(start, addDays(start, 6));
}

function rollingBounds(civilDate, days) {
  return boundsFromCivilDates(addDays(civilDate, -(days - 1)), civilDate);
}

function resolveNamedRange(text, now = new Date()) {
  const today = kigaliDate(now);
  const normalized = String(text || "").toLowerCase();
  if (/\byesterday\b/.test(normalized)) {
    const day = addDays(today, -1);
    return boundsFromCivilDates(day, day);
  }
  if (/\btoday\b/.test(normalized)) {
    return boundsFromCivilDates(today, today);
  }
  if (/\bthis week\b/.test(normalized)) {
    return weekBounds(today);
  }
  if (/\blast month\b/.test(normalized)) {
    return previousMonthBounds(today);
  }
  if (/\bthis month\b/.test(normalized)) {
    return monthBounds(today);
  }
  if (/\blast 7 days\b/.test(normalized)) {
    return rollingBounds(today, 7);
  }
  if (/\blast 30 days\b/.test(normalized)) {
    return rollingBounds(today, 30);
  }
  return null;
}

module.exports = {
  KIGALI_OFFSET_MS,
  MAX_INCLUSIVE_DAYS,
  kigaliDate,
  parseCivilDate,
  addDays,
  inclusiveDays,
  boundsFromCivilDates,
  resolveNamedRange,
  startOfKigaliDayUtc,
};
