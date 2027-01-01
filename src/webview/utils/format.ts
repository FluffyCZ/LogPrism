import {
  DEFAULT_SLOW_DELTA_THRESHOLD_MS,
  type LogFormat,
  type LogLevel,
  type SourceLink,
} from '../../shared/types';

export const DISPLAY_LEVELS: readonly LogLevel[] = [
  'fatal',
  'error',
  'warn',
  'info',
  'debug',
  'trace',
  'unknown',
] as const;

export const SLOW_DELTA_THRESHOLD_MS = DEFAULT_SLOW_DELTA_THRESHOLD_MS;

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatCompactCount(count: number): string {
  if (count >= 1_000_000) {
    return `${(count / 1_000_000).toFixed(1)}M`;
  }
  if (count >= 10_000) {
    return `${(count / 1_000).toFixed(1)}k`;
  }
  return count.toLocaleString('en-US');
}

function pad2(value: number): string {
  return value < 10 ? `0${value}` : `${value}`;
}

function pad3(value: number): string {
  if (value < 10) {
    return `00${value}`;
  }
  if (value < 100) {
    return `0${value}`;
  }
  return `${value}`;
}

/**
 * Formats a UTC timestamp in compact `HH:mm:ss.SSS` form for dense log table cells.
 */
export function formatCompactTime(timestampMs: number | null): string {
  if (timestampMs === null || !Number.isFinite(timestampMs)) {
    return '—';
  }
  const date = new Date(timestampMs);
  return `${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())}:${pad2(date.getUTCSeconds())}.${pad3(date.getUTCMilliseconds())}`;
}

/**
 * Formats a full UTC ISO-8601 timestamp for hover tooltips and inspector headers.
 */
export function formatFullTimestamp(timestampMs: number | null): string {
  if (timestampMs === null || !Number.isFinite(timestampMs)) {
    return 'No timestamp';
  }
  return new Date(timestampMs).toISOString().replace('T', ' ').replace('Z', ' UTC');
}

/**
 * Formats a short time label for histogram axes and range chips.
 */
export function formatHistogramLabel(timestampMs: number, spanMs: number): string {
  const date = new Date(timestampMs);
  const timePart = `${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())}:${pad2(date.getUTCSeconds())}`;
  if (spanMs >= 24 * 60 * 60 * 1000) {
    const datePart = `${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
    return `${datePart} ${timePart}`;
  }
  if (spanMs < 5000) {
    return `${timePart}.${pad3(date.getUTCMilliseconds())}`;
  }
  return timePart;
}

/**
 * Formats Δt between consecutive matched entries (`+12 ms`, `+1.4 s`, `+2m 14s`, `-4 ms`).
 */
export function formatDeltaMs(deltaMs: number | null): string {
  if (deltaMs === null || !Number.isFinite(deltaMs)) {
    return '';
  }
  const sign = deltaMs < 0 ? '-' : '+';
  const abs = Math.abs(deltaMs);
  if (abs < 1000) {
    return `${sign}${Math.round(abs)} ms`;
  }
  if (abs < 60_000) {
    const seconds = abs / 1000;
    return `${sign}${seconds >= 10 ? seconds.toFixed(1) : seconds.toFixed(2)} s`;
  }
  if (abs < 3_600_000) {
    const mins = Math.floor(abs / 60_000);
    const secs = Math.round((abs % 60_000) / 1000);
    return secs > 0 ? `${sign}${mins}m ${secs}s` : `${sign}${mins}m`;
  }
  const hours = Math.floor(abs / 3_600_000);
  const mins = Math.round((abs % 3_600_000) / 60_000);
  return mins > 0 ? `${sign}${hours}h ${mins}m` : `${sign}${hours}h`;
}

export function isSlowDelta(
  deltaMs: number | null,
  thresholdMs: number = DEFAULT_SLOW_DELTA_THRESHOLD_MS,
): boolean {
  return deltaMs !== null && Number.isFinite(deltaMs) && deltaMs >= thresholdMs;
}

export function levelShortLabel(level: LogLevel): string {
  switch (level) {
    case 'fatal':
      return 'FTL';
    case 'error':
      return 'ERR';
    case 'warn':
      return 'WRN';
    case 'info':
      return 'INF';
    case 'debug':
      return 'DBG';
    case 'trace':
      return 'TRC';
    case 'unknown':
      return 'UNK';
  }
}

export function levelFullLabel(level: LogLevel): string {
  return level.toUpperCase();
}

export function formatLabel(format: LogFormat): string {
  switch (format) {
    case 'json':
      return 'JSONL';
    case 'logfmt':
      return 'logfmt';
    case 'plaintext':
      return 'Plaintext';
  }
}

export function levelTextClass(level: LogLevel): string {
  switch (level) {
    case 'fatal':
      return 'text-level-fatal';
    case 'error':
      return 'text-level-error';
    case 'warn':
      return 'text-level-warn';
    case 'info':
      return 'text-level-info';
    case 'debug':
      return 'text-level-debug';
    case 'trace':
      return 'text-level-trace';
    case 'unknown':
      return 'text-level-unknown';
  }
}

export function levelDotClass(level: LogLevel): string {
  switch (level) {
    case 'fatal':
      return 'bg-level-fatal';
    case 'error':
      return 'bg-level-error';
    case 'warn':
      return 'bg-level-warn';
    case 'info':
      return 'bg-level-info';
    case 'debug':
      return 'bg-level-debug';
    case 'trace':
      return 'bg-level-trace';
    case 'unknown':
      return 'bg-level-unknown';
  }
}

export function levelRowTintClass(level: LogLevel): string {
  switch (level) {
    case 'fatal':
      return 'row-tint-fatal';
    case 'error':
      return 'row-tint-error';
    case 'warn':
      return 'row-tint-warn';
    default:
      return '';
  }
}

export type RawTextSegment =
  | { readonly kind: 'text'; readonly offset: number; readonly text: string }
  | {
      readonly kind: 'link';
      readonly offset: number;
      readonly text: string;
      readonly link: SourceLink;
    };

/**
 * Splits a raw log entry string into interleaved plain text and clickable `SourceLink` segments
 * using the `rawMatch` tokens returned by the engine.
 */
export function segmentRawTextWithLinks(
  rawText: string,
  sourceLinks: readonly SourceLink[],
): readonly RawTextSegment[] {
  if (rawText.length === 0 || sourceLinks.length === 0) {
    return [{ kind: 'text', offset: 0, text: rawText }];
  }

  interface MatchSpan {
    readonly start: number;
    readonly end: number;
    readonly link: SourceLink;
  }

  const spans: MatchSpan[] = [];

  for (const link of sourceLinks) {
    const needle = link.rawMatch;
    if (needle.length === 0) {
      continue;
    }
    let searchFrom = 0;
    while (searchFrom < rawText.length) {
      const idx = rawText.indexOf(needle, searchFrom);
      if (idx === -1) {
        break;
      }
      spans.push({ start: idx, end: idx + needle.length, link });
      searchFrom = idx + needle.length;
    }
  }

  if (spans.length === 0) {
    return [{ kind: 'text', offset: 0, text: rawText }];
  }

  // Sort by earliest start, then longest match first so nested matches don't fragment larger ones.
  spans.sort((a, b) => (a.start !== b.start ? a.start - b.start : b.end - a.end));

  const segments: RawTextSegment[] = [];
  let cursor = 0;

  for (const span of spans) {
    if (span.start < cursor) {
      continue;
    }
    if (span.start > cursor) {
      segments.push({ kind: 'text', offset: cursor, text: rawText.slice(cursor, span.start) });
    }
    segments.push({
      kind: 'link',
      offset: span.start,
      text: rawText.slice(span.start, span.end),
      link: span.link,
    });
    cursor = span.end;
  }

  if (cursor < rawText.length) {
    segments.push({ kind: 'text', offset: cursor, text: rawText.slice(cursor) });
  }

  return segments;
}

export function formatSourceLinkChip(link: SourceLink): string {
  const parts = link.filePath.replace(/\\/g, '/').split('/');
  const shortPath = parts.length > 2 ? parts.slice(-2).join('/') : link.filePath;
  return link.column !== undefined
    ? `${shortPath}:${link.line}:${link.column}`
    : `${shortPath}:${link.line}`;
}
