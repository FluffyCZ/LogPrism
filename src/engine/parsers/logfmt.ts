import type { LogLevel } from '../../shared/types';
import { normalizeLevel } from './levels';
import { parseTimestampValue } from './timestamp';

export interface ParsedLogfmtResult {
  readonly timestampMs: number;
  readonly level: LogLevel;
  readonly message: string;
  readonly logger?: string;
  readonly fields: Readonly<Record<string, string>>;
}

function isKeyStartChar(code: number): boolean {
  return (
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 95 || // _
    code === 64 // @
  );
}

function isKeyChar(code: number): boolean {
  return (
    isKeyStartChar(code) ||
    (code >= 48 && code <= 57) || // 0-9
    code === 45 || // -
    code === 46 || // .
    code === 47 // /
  );
}

/**
 * Parses a pure logfmt line (`key=value key2="quoted value"`).
 * Returns null if the line is not valid logfmt (e.g., plaintext prose with a trailing `k=v`).
 */
export function parseLogfmtPairs(line: string): Record<string, string> | null {
  const length = line.length;
  if (length < 3 || !isKeyStartChar(line.charCodeAt(0))) {
    return null;
  }

  const pairs: Record<string, string> = {};
  let pairCount = 0;
  let index = 0;

  while (index < length) {
    // Skip spaces or tabs between pairs
    while (index < length) {
      const code = line.charCodeAt(index);
      if (code === 32 || code === 9) {
        index += 1;
      } else {
        break;
      }
    }
    if (index >= length) {
      break;
    }

    if (!isKeyStartChar(line.charCodeAt(index))) {
      return null;
    }

    const keyStart = index;
    index += 1;
    while (index < length && isKeyChar(line.charCodeAt(index))) {
      index += 1;
    }

    if (index >= length || line.charCodeAt(index) !== 61) {
      // Missing '=' means bare prose token, not pure logfmt
      return null;
    }

    const key = line.slice(keyStart, index);
    index += 1; // skip '='

    let value = '';
    if (index < length && line.charCodeAt(index) === 34) {
      // Quoted value
      index += 1; // skip opening '"'
      let closed = false;
      const chars: string[] = [];
      while (index < length) {
        const ch = line.charAt(index);
        if (ch === '\\' && index + 1 < length) {
          const next = line.charAt(index + 1);
          if (next === 'n') {
            chars.push('\n');
          } else if (next === 'r') {
            chars.push('\r');
          } else if (next === 't') {
            chars.push('\t');
          } else {
            chars.push(next);
          }
          index += 2;
          continue;
        }
        if (ch === '"') {
          index += 1;
          closed = true;
          break;
        }
        chars.push(ch);
        index += 1;
      }
      if (!closed) {
        return null;
      }
      // Next char must be whitespace or end of line
      if (index < length && line.charCodeAt(index) !== 32 && line.charCodeAt(index) !== 9) {
        return null;
      }
      value = chars.join('');
    } else {
      // Unquoted value until whitespace
      const valueStart = index;
      while (index < length) {
        const code = line.charCodeAt(index);
        if (code === 32 || code === 9) {
          break;
        }
        index += 1;
      }
      value = line.slice(valueStart, index);
    }

    pairs[key] = value;
    pairCount += 1;
  }

  return pairCount >= 2 ? pairs : null;
}

const LOGFMT_TIMESTAMP_KEYS = ['ts', 'time', 'timestamp', '@timestamp', 't', 'date'] as const;
const LOGFMT_LEVEL_KEYS = ['level', 'lvl', 'severity'] as const;
const LOGFMT_MESSAGE_KEYS = ['msg', 'message', 'event', 'err', 'error'] as const;
const LOGFMT_LOGGER_KEYS = [
  'logger',
  'service',
  'component',
  'caller',
  'module',
  'source',
] as const;

export function parseLogfmtLine(line: string): ParsedLogfmtResult | null {
  const pairs = parseLogfmtPairs(line);
  if (pairs === null) {
    return null;
  }

  let timestampMs = Number.NaN;
  for (const key of LOGFMT_TIMESTAMP_KEYS) {
    const val = pairs[key];
    if (val !== undefined) {
      const parsed = parseTimestampValue(val);
      if (!Number.isNaN(parsed)) {
        timestampMs = parsed;
        break;
      }
    }
  }

  let level: LogLevel = 'unknown';
  for (const key of LOGFMT_LEVEL_KEYS) {
    const val = pairs[key];
    if (val !== undefined) {
      const normalized = normalizeLevel(val);
      if (normalized !== 'unknown') {
        level = normalized;
        break;
      }
    }
  }

  let message = '';
  for (const key of LOGFMT_MESSAGE_KEYS) {
    const val = pairs[key];
    if (val !== undefined && val.length > 0) {
      message = val;
      break;
    }
  }
  if (message.length === 0) {
    message = line;
  }

  let logger: string | undefined;
  for (const key of LOGFMT_LOGGER_KEYS) {
    const val = pairs[key];
    if (val !== undefined && val.length > 0) {
      logger = val;
      break;
    }
  }

  return {
    timestampMs,
    level,
    message,
    ...(logger !== undefined ? { logger } : {}),
    fields: pairs,
  };
}
