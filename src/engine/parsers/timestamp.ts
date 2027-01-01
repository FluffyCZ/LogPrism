export interface TimestampMatch {
  readonly timestampMs: number;
  readonly endIndex: number;
}

const MONTH_NAME_TO_INDEX: ReadonlyMap<string, number> = new Map([
  ['jan', 0],
  ['feb', 1],
  ['mar', 2],
  ['apr', 3],
  ['may', 4],
  ['jun', 5],
  ['jul', 6],
  ['aug', 7],
  ['sep', 8],
  ['oct', 9],
  ['nov', 10],
  ['dec', 11],
]);

function readDigits(text: string, start: number, length: number): number {
  if (start + length > text.length) {
    return -1;
  }
  let value = 0;
  for (let i = 0; i < length; i += 1) {
    const code = text.charCodeAt(start + i) - 48;
    if (code < 0 || code > 9) {
      return -1;
    }
    value = value * 10 + code;
  }
  return value;
}

function isDigitCode(code: number): boolean {
  return code >= 48 && code <= 57;
}

/**
 * Fast, allocation-free parser for ISO-8601 and space/slash-separated timestamps:
 *   YYYY-MM-DD[T ]HH:mm:ss([.,]fff...)?(Z|[+-]HH:?MM)?
 *   YYYY/MM/DD[T ]HH:mm:ss([.,]fff...)?(Z|[+-]HH:?MM)?
 */
export function parseIsoLikePrefix(text: string, start: number): TimestampMatch | null {
  if (start + 19 > text.length) {
    return null;
  }

  const sep1 = text.charCodeAt(start + 4);
  const sep2 = text.charCodeAt(start + 7);
  if ((sep1 !== 45 && sep1 !== 47) || sep2 !== sep1) {
    return null;
  }

  const dateTimeSep = text.charCodeAt(start + 10);
  // 'T' (84), 't' (116), or ' ' (32)
  if (dateTimeSep !== 84 && dateTimeSep !== 116 && dateTimeSep !== 32) {
    return null;
  }

  if (text.charCodeAt(start + 13) !== 58 || text.charCodeAt(start + 16) !== 58) {
    return null;
  }

  const year = readDigits(text, start, 4);
  const month = readDigits(text, start + 5, 2);
  const day = readDigits(text, start + 8, 2);
  const hour = readDigits(text, start + 11, 2);
  const minute = readDigits(text, start + 14, 2);
  const second = readDigits(text, start + 17, 2);

  if (
    year < 1970 ||
    year > 2199 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 60
  ) {
    return null;
  }

  let cursor = start + 19;
  let millis = 0;

  // Optional fractional seconds (.SSS or ,SSS, up to nanoseconds)
  if (cursor < text.length) {
    const fracSep = text.charCodeAt(cursor);
    if (fracSep === 46 || fracSep === 44) {
      let fracStart = cursor + 1;
      let fracEnd = fracStart;
      while (fracEnd < text.length && isDigitCode(text.charCodeAt(fracEnd))) {
        fracEnd += 1;
      }
      const fracLen = fracEnd - fracStart;
      if (fracLen > 0) {
        const d1 = text.charCodeAt(fracStart) - 48;
        const d2 = fracLen >= 2 ? text.charCodeAt(fracStart + 1) - 48 : 0;
        const d3 = fracLen >= 3 ? text.charCodeAt(fracStart + 2) - 48 : 0;
        millis = d1 * 100 + d2 * 10 + d3;
        cursor = fracEnd;
      }
      fracStart = fracEnd;
    }
  }

  let offsetMinutes = 0;

  // Optional timezone designator: Z, z, +HH:MM, -HHMM, +HH
  if (cursor < text.length) {
    const tzChar = text.charCodeAt(cursor);
    if (tzChar === 90 || tzChar === 122) {
      // 'Z' or 'z'
      cursor += 1;
    } else if (tzChar === 43 || tzChar === 45) {
      // '+' or '-'
      const sign = tzChar === 43 ? 1 : -1;
      const tzHour = readDigits(text, cursor + 1, 2);
      if (tzHour >= 0 && tzHour <= 23) {
        let tzCursor = cursor + 3;
        let tzMin = 0;
        if (tzCursor < text.length && text.charCodeAt(tzCursor) === 58) {
          const parsedMin = readDigits(text, tzCursor + 1, 2);
          if (parsedMin >= 0 && parsedMin <= 59) {
            tzMin = parsedMin;
            tzCursor += 3;
          }
        } else if (tzCursor + 2 <= text.length) {
          const parsedMin = readDigits(text, tzCursor, 2);
          if (parsedMin >= 0 && parsedMin <= 59) {
            tzMin = parsedMin;
            tzCursor += 2;
          }
        }
        offsetMinutes = sign * (tzHour * 60 + tzMin);
        cursor = tzCursor;
      }
    }
  }

  const timestampMs =
    Date.UTC(year, month - 1, day, hour, minute, Math.min(second, 59), millis) -
    offsetMinutes * 60_000;

  if (!Number.isFinite(timestampMs)) {
    return null;
  }

  return { timestampMs, endIndex: cursor };
}

const CLF_TIMESTAMP_REGEX =
  /^(\d{2})\/([A-Za-z]{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2})(?:\s*([+-])(\d{2})(\d{2}))?/;

const SYSLOG_TIMESTAMP_REGEX =
  /^([A-Za-z]{3})\s+(\d{1,2})\s+(\d{2}):(\d{2}):(\d{2})(?:[.,](\d{1,6}))?(?=\s|$)/;

function parseClfPrefix(text: string, start: number): TimestampMatch | null {
  const slice = text.slice(start, start + 32);
  const match = CLF_TIMESTAMP_REGEX.exec(slice);
  if (match === null) {
    return null;
  }
  const day = Number(match[1]);
  const monthName = match[2]?.toLowerCase() ?? '';
  const month = MONTH_NAME_TO_INDEX.get(monthName);
  const year = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (month === undefined) {
    return null;
  }

  let offsetMinutes = 0;
  if (match[7] !== undefined && match[8] !== undefined && match[9] !== undefined) {
    const sign = match[7] === '+' ? 1 : -1;
    offsetMinutes = sign * (Number(match[8]) * 60 + Number(match[9]));
  }

  const timestampMs = Date.UTC(year, month, day, hour, minute, second, 0) - offsetMinutes * 60_000;
  return { timestampMs, endIndex: start + match[0].length };
}

function parseSyslogPrefix(text: string, start: number): TimestampMatch | null {
  const slice = text.slice(start, start + 26);
  const match = SYSLOG_TIMESTAMP_REGEX.exec(slice);
  if (match === null) {
    return null;
  }
  const monthName = match[1]?.toLowerCase() ?? '';
  const month = MONTH_NAME_TO_INDEX.get(monthName);
  if (month === undefined) {
    return null;
  }
  const day = Number(match[2]);
  const hour = Number(match[3]);
  const minute = Number(match[4]);
  const second = Number(match[5]);
  if (day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    return null;
  }
  let millis = 0;
  const frac = match[6];
  if (frac !== undefined && frac.length > 0) {
    const padded = frac.padEnd(3, '0').slice(0, 3);
    millis = Number(padded);
  }
  const year = new Date().getUTCFullYear();
  const timestampMs = Date.UTC(year, month, day, hour, minute, second, millis);
  return { timestampMs, endIndex: start + match[0].length };
}

/**
 * Extracts a leading timestamp from a raw log line, including optional brackets
 * (`[2026-01-15T08:00:00.001Z]`), ISO-8601, datetime, CLF, and syslog formats.
 */
export function extractLeadingTimestamp(line: string): TimestampMatch | null {
  if (line.length < 15) {
    return null;
  }

  const firstCode = line.charCodeAt(0);
  const bracketed = firstCode === 91; // '['
  const start = bracketed ? 1 : 0;

  let match = parseIsoLikePrefix(line, start);
  if (match === null) {
    match = parseClfPrefix(line, start);
  }
  if (match === null && !bracketed) {
    match = parseSyslogPrefix(line, start);
  } else if (match === null && bracketed) {
    match = parseSyslogPrefix(line, start);
  }

  if (match === null) {
    return null;
  }

  if (bracketed) {
    if (match.endIndex >= line.length || line.charCodeAt(match.endIndex) !== 93) {
      return null;
    }
    return {
      timestampMs: match.timestampMs,
      endIndex: match.endIndex + 1,
    };
  }

  // Ensure the timestamp ends at a delimiter (whitespace, ']', '|', ',', ';', or EOL)
  if (match.endIndex < line.length) {
    const nextCode = line.charCodeAt(match.endIndex);
    const isDelimiter =
      nextCode === 32 ||
      nextCode === 9 ||
      nextCode === 93 ||
      nextCode === 124 ||
      nextCode === 44 ||
      nextCode === 59;
    if (!isDelimiter) {
      return null;
    }
  }

  return match;
}

/**
 * Normalizes epoch numbers (seconds, milliseconds, microseconds, nanoseconds) into epoch ms.
 */
export function normalizeEpochNumber(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return Number.NaN;
  }
  // Seconds (e.g. 1700000000)
  if (value >= 1e9 && value < 1e11) {
    return Math.round(value * 1000);
  }
  // Milliseconds (e.g. 1700000000000)
  if (value >= 1e11 && value < 1e14) {
    return Math.round(value);
  }
  // Microseconds
  if (value >= 1e14 && value < 1e17) {
    return Math.round(value / 1000);
  }
  // Nanoseconds
  if (value >= 1e17 && value < 1e20) {
    return Math.round(value / 1_000_000);
  }
  return Number.NaN;
}

/**
 * Parses a structured timestamp field value (ISO string, datetime string, or epoch s/ms).
 */
export function parseTimestampValue(value: unknown): number {
  if (typeof value === 'number') {
    return normalizeEpochNumber(value);
  }
  if (typeof value !== 'string') {
    return Number.NaN;
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return Number.NaN;
  }

  const isoMatch = parseIsoLikePrefix(trimmed, 0);
  if (isoMatch !== null && isoMatch.endIndex === trimmed.length) {
    return isoMatch.timestampMs;
  }

  // Numeric string representing epoch s / ms (possibly float seconds like "1736928000.123")
  if (/^\d{10,19}(?:\.\d+)?$/.test(trimmed)) {
    return normalizeEpochNumber(Number(trimmed));
  }

  const clfMatch = parseClfPrefix(trimmed, 0);
  if (clfMatch !== null) {
    return clfMatch.timestampMs;
  }

  const syslogMatch = parseSyslogPrefix(trimmed, 0);
  if (syslogMatch !== null) {
    return syslogMatch.timestampMs;
  }

  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}
