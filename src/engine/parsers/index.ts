import type { LogFormat, LogLevel, SourceLink } from '../../shared/types';
import { extractEmbeddedJsonObject, parseJsonLine } from './jsonl';
import { parseLogfmtLine, parseLogfmtPairs } from './logfmt';
import { computeNextJsonBraceDepth, isContinuationLine, type FoldContext } from './multiline';
import { parsePlaintextLine } from './plaintext';
import { extractSourceLinks } from './sourceLinks';

export interface IndexLineResult {
  readonly isContinuation: boolean;
  readonly timestampMs: number;
  readonly level: LogLevel;
  readonly format: LogFormat;
  readonly hasStructuredData: boolean;
  readonly nextOpenJsonBraceDepth: number;
}

export interface HydratedEntrySummary {
  readonly timestampMs: number;
  readonly level: LogLevel;
  readonly format: LogFormat;
  readonly message: string;
  readonly logger?: string;
  readonly hasStructuredData: boolean;
}

export interface HydratedEntryDetail extends HydratedEntrySummary {
  readonly fields: Readonly<Record<string, unknown>> | null;
  readonly sourceLinks: readonly SourceLink[];
}

function getFirstLine(rawText: string): string {
  const newlineIndex = rawText.indexOf('\n');
  if (newlineIndex === -1) {
    return rawText.endsWith('\r') ? rawText.slice(0, -1) : rawText;
  }
  const end =
    newlineIndex > 0 && rawText.charCodeAt(newlineIndex - 1) === 13
      ? newlineIndex - 1
      : newlineIndex;
  return rawText.slice(0, end);
}

/**
 * Fast per-line parser executed during streaming byte-offset indexing.
 * Avoids source-link extraction and deep field retention.
 */
export function parseLineForIndex(line: string, foldContext: FoldContext): IndexLineResult {
  // 1. Standalone JSONL object at column 0 always starts a new entry (even if previous line was malformed JSON).
  if (line.length >= 2 && line.charCodeAt(0) === 123) {
    const jsonResult = parseJsonLine(line);
    if (jsonResult !== null) {
      return {
        isContinuation: false,
        timestampMs: jsonResult.timestampMs,
        level: jsonResult.level,
        format: 'json',
        hasStructuredData: true,
        nextOpenJsonBraceDepth: 0,
      };
    }
  }

  const firstCode = line.length > 0 ? line.charCodeAt(0) : 0;
  const startsIndented = firstCode === 32 || firstCode === 9;

  // 2. Pure logfmt at column 0 always starts a new entry.
  if (!startsIndented && line.length >= 3 && line.includes('=')) {
    const logfmtResult = parseLogfmtLine(line);
    if (logfmtResult !== null) {
      return {
        isContinuation: false,
        timestampMs: logfmtResult.timestampMs,
        level: logfmtResult.level,
        format: 'logfmt',
        hasStructuredData: true,
        nextOpenJsonBraceDepth: 0,
      };
    }
  }

  // 3. Plaintext with leading timestamp/level starts a new entry; otherwise check open JSON / continuation rules.
  if (!startsIndented) {
    const plain = parsePlaintextLine(line, false);
    if (plain.hasLeadingTimestamp || plain.hasLeadingLevel) {
      return {
        isContinuation: false,
        timestampMs: plain.timestampMs,
        level: plain.level,
        format: 'plaintext',
        hasStructuredData: plain.hasStructuredData,
        nextOpenJsonBraceDepth: computeNextJsonBraceDepth(line, 0),
      };
    }

    if (isContinuationLine(line, foldContext)) {
      return {
        isContinuation: true,
        timestampMs: Number.NaN,
        level: 'unknown',
        format: 'plaintext',
        hasStructuredData: false,
        nextOpenJsonBraceDepth: computeNextJsonBraceDepth(line, foldContext.openJsonBraceDepth),
      };
    }

    return {
      isContinuation: false,
      timestampMs: plain.timestampMs,
      level: plain.level,
      format: 'plaintext',
      hasStructuredData: plain.hasStructuredData,
      nextOpenJsonBraceDepth: computeNextJsonBraceDepth(line, 0),
    };
  }

  // 4. Indented line (or line inside open multiline JSON): fold into previous entry if one exists.
  if (isContinuationLine(line, foldContext)) {
    return {
      isContinuation: true,
      timestampMs: Number.NaN,
      level: 'unknown',
      format: 'plaintext',
      hasStructuredData: false,
      nextOpenJsonBraceDepth: computeNextJsonBraceDepth(line, foldContext.openJsonBraceDepth),
    };
  }

  const fallbackPlain = parsePlaintextLine(line.trimStart(), false);
  return {
    isContinuation: false,
    timestampMs: fallbackPlain.timestampMs,
    level: fallbackPlain.level,
    format: 'plaintext',
    hasStructuredData: fallbackPlain.hasStructuredData,
    nextOpenJsonBraceDepth: computeNextJsonBraceDepth(line, 0),
  };
}

/**
 * Hydrates display metadata for a logical entry (used during virtualized `fetchRows`).
 */
export function parseEntryForRow(rawText: string): HydratedEntrySummary {
  const firstLine = getFirstLine(rawText);

  if (firstLine.length >= 2 && firstLine.charCodeAt(0) === 123) {
    const jsonResult = parseJsonLine(firstLine);
    if (jsonResult !== null) {
      return {
        timestampMs: jsonResult.timestampMs,
        level: jsonResult.level,
        format: 'json',
        message: jsonResult.message,
        ...(jsonResult.logger !== undefined ? { logger: jsonResult.logger } : {}),
        hasStructuredData: true,
      };
    }
  }

  if (firstLine.length >= 3 && firstLine.includes('=')) {
    const logfmtResult = parseLogfmtLine(firstLine);
    if (logfmtResult !== null) {
      return {
        timestampMs: logfmtResult.timestampMs,
        level: logfmtResult.level,
        format: 'logfmt',
        message: logfmtResult.message,
        ...(logfmtResult.logger !== undefined ? { logger: logfmtResult.logger } : {}),
        hasStructuredData: true,
      };
    }
  }

  const plain = parsePlaintextLine(firstLine, false);
  return {
    timestampMs: plain.timestampMs,
    level: plain.level,
    format: 'plaintext',
    message: plain.message,
    ...(plain.logger !== undefined ? { logger: plain.logger } : {}),
    hasStructuredData: plain.hasStructuredData,
  };
}

/**
 * Extracts structured fields for an entry (used by field filters and detail inspection).
 */
export function extractStructuredFields(
  rawText: string,
  format: LogFormat,
): Readonly<Record<string, unknown>> | null {
  const firstLine = getFirstLine(rawText);

  if (format === 'json') {
    const jsonResult = parseJsonLine(firstLine);
    return jsonResult?.fields ?? null;
  }

  if (format === 'logfmt') {
    return parseLogfmtPairs(firstLine);
  }

  // Plaintext may contain an embedded JSON object (single-line or folded multiline JSON)
  return extractEmbeddedJsonObject(rawText);
}

/**
 * Performs full on-demand parsing for the inspector panel: structured fields + source code links.
 */
export function parseEntryForDetail(rawText: string): HydratedEntryDetail {
  const firstLine = getFirstLine(rawText);
  const sourceLinks = extractSourceLinks(rawText);

  if (firstLine.length >= 2 && firstLine.charCodeAt(0) === 123) {
    const jsonResult = parseJsonLine(firstLine);
    if (jsonResult !== null) {
      return {
        timestampMs: jsonResult.timestampMs,
        level: jsonResult.level,
        format: 'json',
        message: jsonResult.message,
        ...(jsonResult.logger !== undefined ? { logger: jsonResult.logger } : {}),
        hasStructuredData: true,
        fields: jsonResult.fields,
        sourceLinks,
      };
    }
  }

  if (firstLine.length >= 3 && firstLine.includes('=')) {
    const logfmtResult = parseLogfmtLine(firstLine);
    if (logfmtResult !== null) {
      return {
        timestampMs: logfmtResult.timestampMs,
        level: logfmtResult.level,
        format: 'logfmt',
        message: logfmtResult.message,
        ...(logfmtResult.logger !== undefined ? { logger: logfmtResult.logger } : {}),
        hasStructuredData: true,
        fields: logfmtResult.fields,
        sourceLinks,
      };
    }
  }

  const plain = parsePlaintextLine(firstLine, false);
  const embedded = extractEmbeddedJsonObject(rawText);
  return {
    timestampMs: plain.timestampMs,
    level: plain.level,
    format: 'plaintext',
    message: plain.message,
    ...(plain.logger !== undefined ? { logger: plain.logger } : {}),
    hasStructuredData: embedded !== null,
    fields: embedded,
    sourceLinks,
  };
}
