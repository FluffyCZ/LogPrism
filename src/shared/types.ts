/**
 * Core domain types shared across the Engine, Extension Host, and Webview.
 * Must remain strictly environment-agnostic (no vscode, Node, or DOM imports).
 */

export const LOG_LEVELS = ['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'unknown'] as const;

export type LogLevel = (typeof LOG_LEVELS)[number];

export const LOG_FORMATS = ['plaintext', 'json', 'logfmt'] as const;

export type LogFormat = (typeof LOG_FORMATS)[number];

export type LevelCounts = Readonly<Record<LogLevel, number>>;

export type MutableLevelCounts = Record<LogLevel, number>;

export const DEFAULT_HISTOGRAM_BUCKETS = 80;
export const MIN_HISTOGRAM_BUCKETS = 20;
export const MAX_HISTOGRAM_BUCKETS = 200;

export const DEFAULT_SLOW_DELTA_THRESHOLD_MS = 1000;
export const MIN_SLOW_DELTA_THRESHOLD_MS = 50;

export const DEFAULT_TAIL_POLL_INTERVAL_MS = 750;
export const MIN_TAIL_POLL_INTERVAL_MS = 200;
export const MAX_TAIL_POLL_INTERVAL_MS = 10_000;

export interface LogPrismSettings {
  readonly histogramBucketCount: number;
  readonly slowDeltaThresholdMs: number;
  readonly tailPollIntervalMs: number;
}

export const DEFAULT_LOGPRISM_SETTINGS: LogPrismSettings = {
  histogramBucketCount: DEFAULT_HISTOGRAM_BUCKETS,
  slowDeltaThresholdMs: DEFAULT_SLOW_DELTA_THRESHOLD_MS,
  tailPollIntervalMs: DEFAULT_TAIL_POLL_INTERVAL_MS,
};

function clampInteger(value: unknown, fallback: number, min: number, max?: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  const floored = Math.floor(value);
  if (floored < min) {
    return min;
  }
  if (max !== undefined && floored > max) {
    return max;
  }
  return floored;
}

export function normalizeLogPrismSettings(
  input?: Partial<Record<keyof LogPrismSettings, unknown>>,
): LogPrismSettings {
  return {
    histogramBucketCount: clampInteger(
      input?.histogramBucketCount,
      DEFAULT_HISTOGRAM_BUCKETS,
      MIN_HISTOGRAM_BUCKETS,
      MAX_HISTOGRAM_BUCKETS,
    ),
    slowDeltaThresholdMs: clampInteger(
      input?.slowDeltaThresholdMs,
      DEFAULT_SLOW_DELTA_THRESHOLD_MS,
      MIN_SLOW_DELTA_THRESHOLD_MS,
    ),
    tailPollIntervalMs: clampInteger(
      input?.tailPollIntervalMs,
      DEFAULT_TAIL_POLL_INTERVAL_MS,
      MIN_TAIL_POLL_INTERVAL_MS,
      MAX_TAIL_POLL_INTERVAL_MS,
    ),
  };
}

export function createEmptyLevelCounts(): MutableLevelCounts {
  return {
    trace: 0,
    debug: 0,
    info: 0,
    warn: 0,
    error: 0,
    fatal: 0,
    unknown: 0,
  };
}

export interface SourceLink {
  readonly filePath: string;
  readonly line: number;
  readonly column?: number;
  readonly rawMatch: string;
}

export interface LogEntry {
  readonly entryIndex: number;
  readonly lineNumber: number;
  readonly lineCount: number;
  readonly byteOffset: number;
  readonly byteLength: number;
  readonly timestampMs: number | null;
  readonly deltaMs: number | null;
  readonly level: LogLevel;
  readonly format: LogFormat;
  readonly message: string;
  readonly logger?: string;
  readonly isMultiline: boolean;
  readonly hasStructuredData: boolean;
}

export interface LogEntryDetail {
  readonly entryIndex: number;
  readonly lineNumber: number;
  readonly lineCount: number;
  readonly byteOffset: number;
  readonly byteLength: number;
  readonly timestampMs: number | null;
  readonly level: LogLevel;
  readonly format: LogFormat;
  readonly message: string;
  readonly logger?: string;
  readonly raw: string;
  readonly fields: Readonly<Record<string, unknown>> | null;
  readonly sourceLinks: readonly SourceLink[];
}

export interface HistogramBucket {
  readonly startMs: number;
  readonly endMs: number;
  readonly total: number;
  readonly counts: LevelCounts;
}

export interface TimeRange {
  readonly startMs: number;
  readonly endMs: number;
}

export interface SearchQuery {
  readonly text: string;
  readonly isRegex: boolean;
  readonly caseSensitive: boolean;
}

export interface FieldFilter {
  readonly key: string;
  readonly value: string;
}

export interface FilterQuery {
  readonly levels?: readonly LogLevel[];
  readonly timeRange?: TimeRange;
  readonly search?: SearchQuery;
  readonly fieldFilters?: readonly FieldFilter[];
}

export interface FileStats {
  readonly filePath: string;
  readonly fileName: string;
  readonly fileSizeBytes: number;
  readonly totalLines: number;
  readonly totalEntries: number;
  readonly indexedBytes: number;
  readonly loadTimeMs: number;
  readonly minTimestampMs: number | null;
  readonly maxTimestampMs: number | null;
}
