const UNIT_MS = {
  d: 24 * 60 * 60 * 1000,
  day: 24 * 60 * 60 * 1000,
  days: 24 * 60 * 60 * 1000,
  天: 24 * 60 * 60 * 1000,
  h: 60 * 60 * 1000,
  hr: 60 * 60 * 1000,
  hrs: 60 * 60 * 1000,
  hour: 60 * 60 * 1000,
  hours: 60 * 60 * 1000,
  小时: 60 * 60 * 1000,
  时: 60 * 60 * 1000,
  m: 60 * 1000,
  min: 60 * 1000,
  mins: 60 * 1000,
  minute: 60 * 1000,
  minutes: 60 * 1000,
  分钟: 60 * 1000,
  分: 60 * 1000,
  s: 1000,
  sec: 1000,
  secs: 1000,
  second: 1000,
  seconds: 1000,
  秒钟: 1000,
  秒: 1000,
};

const DURATION_TOKEN_RE = /(\d+(?:\.\d+)?)\s*(days?|hrs?|hours?|mins?|minutes?|secs?|seconds?|小时|分钟|秒钟|[dhms天时分秒])/gi;

/**
 * Parses a human-readable relative duration into milliseconds.
 * Supports English and Chinese forms, e.g. "2h34m", "2h 34m", "154m", "90s", "2小时34分", "45分钟", "1d2h".
 *
 * @param {string | number} input
 * @returns {number}
 */
export function parseDurationMs(input) {
  if (typeof input === "number") {
    if (!Number.isFinite(input) || input < 0) {
      throw new Error(`Invalid duration number: ${input}`);
    }
    return Math.round(input);
  }

  const raw = String(input ?? "").trim();
  if (!raw) {
    throw new Error("Duration cannot be empty.");
  }

  if (/^0(?:[dhms小时分钟秒]+)?$/i.test(raw)) {
    return 0;
  }

  let total = 0;
  let matched = false;
  let remainder = raw;

  DURATION_TOKEN_RE.lastIndex = 0;
  let m;
  while ((m = DURATION_TOKEN_RE.exec(raw)) !== null) {
    matched = true;
    const value = Number(m[1]);
    const unitKey = m[2].toLowerCase();
    const factor = UNIT_MS[unitKey];
    if (!factor || !Number.isFinite(value)) {
      throw new Error(`Invalid duration token "${m[0]}" in "${raw}".`);
    }
    total += value * factor;
    remainder = remainder.replace(m[0], "");
  }

  if (!matched || remainder.replace(/[\s,，+钟]/g, "").length > 0) {
    throw new Error(
      `Invalid duration "${raw}". Examples: "2h34m", "154m", "90s", "2小时34分", "1d2h".`
    );
  }

  return Math.round(total);
}

/**
 * Formats a Date as an RFC3339 timestamp with the local timezone offset.
 * Example: "2026-12-30T03:40:00+08:00".
 *
 * @param {Date} date
 * @returns {string}
 */
export function formatIsoWithOffset(date) {
  const pad = (n) => String(n).padStart(2, "0");
  const offsetMin = -date.getTimezoneOffset();
  const sign = offsetMin >= 0 ? "+" : "-";
  const absMin = Math.abs(offsetMin);
  const offH = pad(Math.floor(absMin / 60));
  const offM = pad(absMin % 60);

  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
    `${sign}${offH}:${offM}`
  );
}

/**
 * Parses an absolute time specification into a Date.
 * Supported:
 * - "HH:mm" or "HH:mm:ss" (rolls over to tomorrow if already passed)
 * - "tomorrow HH:mm" or "明天 HH:mm"
 * - "YYYY-MM-DD HH:mm[:ss]"
 * - ISO-8601 strings
 *
 * @param {string} raw
 * @param {Date} now
 * @returns {Date}
 */
function parseAbsoluteTime(raw, now) {
  const text = String(raw).trim();
  if (!text) {
    throw new Error("Absolute time cannot be empty.");
  }

  const timeOnly = text.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (timeOnly) {
    const h = Number(timeOnly[1]);
    const m = Number(timeOnly[2]);
    const s = Number(timeOnly[3] ?? 0);
    if (h > 23 || m > 59 || s > 59) {
      throw new Error(`Invalid clock time "${text}".`);
    }
    const candidate = new Date(now.getTime());
    candidate.setHours(h, m, s, 0);
    if (candidate.getTime() <= now.getTime()) {
      candidate.setDate(candidate.getDate() + 1);
    }
    return candidate;
  }

  const tomorrowMatch = text.match(/^(?:tomorrow|明天)\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/i);
  if (tomorrowMatch) {
    const h = Number(tomorrowMatch[1]);
    const m = Number(tomorrowMatch[2]);
    const s = Number(tomorrowMatch[3] ?? 0);
    if (h > 23 || m > 59 || s > 59) {
      throw new Error(`Invalid clock time "${text}".`);
    }
    const candidate = new Date(now.getTime());
    candidate.setDate(candidate.getDate() + 1);
    candidate.setHours(h, m, s, 0);
    return candidate;
  }

  const localDateTime = text.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (localDateTime) {
    const [, y, mo, d, h, mi, s] = localDateTime;
    const candidate = new Date(
      Number(y),
      Number(mo) - 1,
      Number(d),
      Number(h),
      Number(mi),
      Number(s ?? 0),
      0
    );
    if (Number.isNaN(candidate.getTime())) {
      throw new Error(`Invalid date/time "${text}".`);
    }
    return candidate;
  }

  const parsedMs = Date.parse(text);
  if (Number.isNaN(parsedMs)) {
    throw new Error(
      `Invalid time "${text}". Examples: "03:40", "tomorrow 08:00", "2026-12-31 09:00", or ISO-8601.`
    );
  }
  return new Date(parsedMs);
}

/**
 * Resolves either a relative duration (`inDuration`) or absolute time (`at`) plus an optional safety buffer.
 * Defaults buffer to "3m" for relative durations and "0m" for explicit absolute times.
 *
 * @param {object} options
 * @param {string} [options.at]
 * @param {string} [options.inDuration]
 * @param {string | number} [options.buffer]
 * @param {Date} [options.now]
 * @returns {{ resumeAt: Date, iso: string, bufferMs: number }}
 */
export function parseResumeTime({ at, inDuration, buffer, now = new Date() }) {
  const hasAt = at !== undefined && at !== null && String(at).trim() !== "";
  const hasIn = inDuration !== undefined && inDuration !== null && String(inDuration).trim() !== "";

  if (hasAt && hasIn) {
    throw new Error("Specify either `at` or `inDuration`, not both.");
  }
  if (!hasAt && !hasIn) {
    throw new Error("Either `at` or `inDuration` is required.");
  }

  const effectiveBuffer = buffer !== undefined && buffer !== null && String(buffer).trim() !== ""
    ? buffer
    : hasIn
      ? "3m"
      : "0m";
  const bufferMs = parseDurationMs(effectiveBuffer);

  const baseMs = hasIn
    ? now.getTime() + parseDurationMs(inDuration)
    : parseAbsoluteTime(at, now).getTime();

  const resumeAt = new Date(baseMs + bufferMs);
  return {
    resumeAt,
    iso: formatIsoWithOffset(resumeAt),
    bufferMs,
  };
}

/**
 * Formats a remaining duration as a compact human-readable countdown.
 *
 * @param {number} targetMs
 * @param {number} [nowMs]
 * @returns {string}
 */
export function formatCountdown(targetMs, nowMs = Date.now()) {
  const diff = targetMs - nowMs;
  if (diff <= 0) {
    return "due now";
  }
  const totalSec = Math.ceil(diff / 1000);
  const d = Math.floor(totalSec / 86400);
  const h = Math.floor((totalSec % 86400) / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;

  const parts = [];
  if (d > 0) parts.push(`${d}d`);
  if (h > 0 || d > 0) parts.push(`${h}h`);
  if (m > 0 || h > 0 || d > 0) parts.push(`${m}m`);
  parts.push(`${s}s`);
  return parts.join(" ");
}
