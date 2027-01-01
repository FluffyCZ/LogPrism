import type { LogLevel } from '../../shared/types';
import { normalizeLevel } from './levels';
import { parseTimestampValue } from './timestamp';

export interface ParsedJsonResult {
  readonly timestampMs: number;
  readonly level: LogLevel;
  readonly message: string;
  readonly logger?: string;
  readonly fields: Readonly<Record<string, unknown>>;
}

const TIMESTAMP_KEYS = ['timestamp', 'time', 'ts', '@timestamp', 'date', 'datetime', 't'] as const;

const LEVEL_KEYS = ['level', 'lvl', 'severity', 'severityText', 'levelName'] as const;

const MESSAGE_KEYS = ['msg', 'message', 'text', 'body', 'event'] as const;

const LOGGER_KEYS = [
  'logger',
  'service',
  'component',
  'name',
  'module',
  'subsystem',
  'source',
] as const;

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function tryParseJsonObject(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function extractTimestampFromJson(obj: Record<string, unknown>): number {
  for (const key of TIMESTAMP_KEYS) {
    const candidate = obj[key];
    if (candidate !== undefined) {
      const ts = parseTimestampValue(candidate);
      if (!Number.isNaN(ts)) {
        return ts;
      }
    }
  }
  return Number.NaN;
}

function extractLevelFromJson(obj: Record<string, unknown>): LogLevel {
  for (const key of LEVEL_KEYS) {
    const candidate = obj[key];
    if (candidate !== undefined) {
      const level = normalizeLevel(candidate);
      if (level !== 'unknown') {
        return level;
      }
    }
  }

  // Support nested ECS-style `log.level`
  const logField = obj['log'];
  if (isPlainObject(logField) && logField['level'] !== undefined) {
    const nestedLevel = normalizeLevel(logField['level']);
    if (nestedLevel !== 'unknown') {
      return nestedLevel;
    }
  }

  return 'unknown';
}

function extractMessageFromJson(obj: Record<string, unknown>, rawFallback: string): string {
  for (const key of MESSAGE_KEYS) {
    const candidate = obj[key];
    if (typeof candidate === 'string' && candidate.length > 0) {
      return candidate;
    }
  }

  const errField = obj['err'];
  if (isPlainObject(errField) && typeof errField['message'] === 'string') {
    return errField['message'];
  }
  if (typeof errField === 'string' && errField.length > 0) {
    return errField;
  }

  const errorField = obj['error'];
  if (isPlainObject(errorField) && typeof errorField['message'] === 'string') {
    return errorField['message'];
  }
  if (typeof errorField === 'string' && errorField.length > 0) {
    return errorField;
  }

  return rawFallback;
}

function extractLoggerFromJson(obj: Record<string, unknown>): string | undefined {
  for (const key of LOGGER_KEYS) {
    const candidate = obj[key];
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }
  return undefined;
}

/**
 * Attempts to parse a single line as a JSONL object (`{...}`).
 * Returns null if the line is not a valid JSON object.
 */
export function parseJsonLine(line: string): ParsedJsonResult | null {
  const trimmed = line.trim();
  if (
    trimmed.length < 2 ||
    trimmed.charCodeAt(0) !== 123 ||
    trimmed.charCodeAt(trimmed.length - 1) !== 125
  ) {
    return null;
  }

  const obj = tryParseJsonObject(trimmed);
  if (obj === null) {
    return null;
  }

  const timestampMs = extractTimestampFromJson(obj);
  const level = extractLevelFromJson(obj);
  const message = extractMessageFromJson(obj, trimmed);
  const logger = extractLoggerFromJson(obj);

  return {
    timestampMs,
    level,
    message,
    ...(logger !== undefined ? { logger } : {}),
    fields: obj,
  };
}

/**
 * Finds and parses the first balanced JSON object (`{...}`) embedded inside a plaintext line.
 */
export function extractEmbeddedJsonObject(text: string): Record<string, unknown> | null {
  let searchFrom = 0;

  while (searchFrom < text.length) {
    const start = text.indexOf('{', searchFrom);
    if (start === -1) {
      return null;
    }

    let depth = 0;
    let inString = false;
    let escaped = false;
    let end = -1;

    for (let i = start; i < text.length; i += 1) {
      const code = text.charCodeAt(i);
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (code === 92) {
          // '\\'
          escaped = true;
        } else if (code === 34) {
          // '"'
          inString = false;
        }
        continue;
      }

      if (code === 34) {
        inString = true;
      } else if (code === 123) {
        depth += 1;
      } else if (code === 125) {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }

    if (end !== -1) {
      const candidate = text.slice(start, end + 1);
      const parsed = tryParseJsonObject(candidate);
      if (parsed !== null) {
        return parsed;
      }
    }

    searchFrom = start + 1;
  }

  return null;
}

/**
 * Lightweight check used during indexing to detect whether a plaintext line
 * likely embeds a JSON object (`{"key":...}`).
 */
export function hasEmbeddedJsonCandidate(text: string): boolean {
  const openIndex = text.indexOf('{');
  if (openIndex === -1) {
    return false;
  }
  const closeIndex = text.lastIndexOf('}');
  if (closeIndex <= openIndex + 1) {
    return false;
  }
  // Quick structural filter before running full JSON extraction:
  // JSON objects either are empty `{}` or contain `"` and `:` inside braces.
  const quoteIndex = text.indexOf('"', openIndex + 1);
  if (quoteIndex === -1 || quoteIndex > closeIndex) {
    return false;
  }
  const colonIndex = text.indexOf(':', quoteIndex + 1);
  if (colonIndex === -1 || colonIndex > closeIndex) {
    return false;
  }
  return extractEmbeddedJsonObject(text) !== null;
}
