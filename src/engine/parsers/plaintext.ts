import type { LogLevel } from '../../shared/types';
import { extractEmbeddedJsonObject, hasEmbeddedJsonCandidate } from './jsonl';
import { normalizeLevel } from './levels';
import { extractLeadingTimestamp } from './timestamp';

export interface ParsedPlaintextResult {
  readonly timestampMs: number;
  readonly hasLeadingTimestamp: boolean;
  readonly hasLeadingLevel: boolean;
  readonly level: LogLevel;
  readonly message: string;
  readonly logger?: string;
  readonly hasStructuredData: boolean;
  readonly fields: Readonly<Record<string, unknown>> | null;
}

const LEADING_LEVEL_REGEX =
  /^(?:\[\s*([A-Za-z]+)\s*\]|\(\s*([A-Za-z]+)\s*\)|([A-Za-z]+)(?=[\s:|\]-]|$))(?:\s*[:|-]\s*|\s+|$)/;

const LEADING_LOGGER_BRACKET_REGEX = /^\[([^\]]{1,64})\]\s*/;

const INLINE_LEVEL_REGEX =
  /(?:^|[\s[\](|])(FATAL|CRITICAL|CRIT|PANIC|ERROR|ERR|WARNING|WARN|INFO|DEBUG|TRACE)(?:[\s\]):|-]|$)/i;

function skipSeparators(text: string, start: number): number {
  let cursor = start;
  while (cursor < text.length) {
    const code = text.charCodeAt(cursor);
    if (code === 32 || code === 9 || code === 45 || code === 124) {
      // ' ', '\t', '-', '|'
      cursor += 1;
    } else {
      break;
    }
  }
  return cursor;
}

interface LevelTokenMatch {
  readonly level: LogLevel;
  readonly endIndex: number;
}

function matchLeadingLevelToken(text: string, start: number): LevelTokenMatch | null {
  const slice = text.slice(start, start + 24);
  const match = LEADING_LEVEL_REGEX.exec(slice);
  if (match === null) {
    return null;
  }
  const token = match[1] ?? match[2] ?? match[3];
  if (token === undefined) {
    return null;
  }
  const level = normalizeLevel(token);
  if (level === 'unknown') {
    return null;
  }
  return {
    level,
    endIndex: start + match[0].length,
  };
}

/**
 * Parses a plaintext log line, extracting leading timestamp, level, optional bracketed logger,
 * message body, and any embedded JSON object.
 */
export function parsePlaintextLine(line: string, extractFields: boolean): ParsedPlaintextResult {
  let cursor = 0;
  let timestampMs = Number.NaN;
  let hasLeadingTimestamp = false;

  const tsMatch = extractLeadingTimestamp(line);
  if (tsMatch !== null) {
    timestampMs = tsMatch.timestampMs;
    hasLeadingTimestamp = true;
    cursor = skipSeparators(line, tsMatch.endIndex);
  }

  let level: LogLevel = 'unknown';
  let hasLeadingLevel = false;
  let logger: string | undefined;

  const levelMatch = matchLeadingLevelToken(line, cursor);
  if (levelMatch !== null) {
    level = levelMatch.level;
    hasLeadingLevel = !hasLeadingTimestamp;
    cursor = levelMatch.endIndex;

    const loggerMatch = LEADING_LOGGER_BRACKET_REGEX.exec(line.slice(cursor));
    if (loggerMatch !== null && loggerMatch[1] !== undefined) {
      logger = loggerMatch[1].trim();
      cursor += loggerMatch[0].length;
    }
  } else {
    // Check `[logger] LEVEL ...` pattern (e.g. `2026-01-15T08:00:00Z [http] ERROR ...`)
    const loggerMatch = LEADING_LOGGER_BRACKET_REGEX.exec(line.slice(cursor));
    if (loggerMatch !== null && loggerMatch[1] !== undefined) {
      const afterLogger = cursor + loggerMatch[0].length;
      const afterLoggerLevel = matchLeadingLevelToken(line, afterLogger);
      if (afterLoggerLevel !== null) {
        logger = loggerMatch[1].trim();
        level = afterLoggerLevel.level;
        cursor = afterLoggerLevel.endIndex;
      } else if (hasLeadingTimestamp) {
        logger = loggerMatch[1].trim();
        cursor = afterLogger;
      }
    }
  }

  // Fallback inline level scan for formats like syslog (`Jan 15 08:00:00 host svc[123]: ERROR ...`)
  if (level === 'unknown') {
    const searchSlice = line.slice(cursor, cursor + 160);
    const inlineMatch = INLINE_LEVEL_REGEX.exec(searchSlice);
    if (inlineMatch !== null && inlineMatch[1] !== undefined) {
      level = normalizeLevel(inlineMatch[1]);
    }
  }

  const remaining = line.slice(cursor).trim();
  const message = remaining.length > 0 ? remaining : line;

  let fields: Readonly<Record<string, unknown>> | null = null;
  let hasStructuredData = false;

  if (extractFields) {
    fields = extractEmbeddedJsonObject(line);
    hasStructuredData = fields !== null;
  } else {
    hasStructuredData = hasEmbeddedJsonCandidate(line);
  }

  return {
    timestampMs,
    hasLeadingTimestamp,
    hasLeadingLevel,
    level,
    message,
    ...(logger !== undefined ? { logger } : {}),
    hasStructuredData,
    fields,
  };
}
