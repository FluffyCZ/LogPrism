import {
  LOG_FORMATS,
  LOG_LEVELS,
  type FieldFilter,
  type FileStats,
  type FilterQuery,
  type HistogramBucket,
  type LevelCounts,
  type LogEntry,
  type LogEntryDetail,
  type LogFormat,
  type LogLevel,
  type LogPrismSettings,
  type SearchQuery,
  type SourceLink,
  type TimeRange,
} from './types';

/**
 * Messages sent from the VS Code Webview UI to the Extension Host.
 */
export type WebviewToHostMessage =
  | { readonly type: 'ready' }
  | { readonly type: 'openRawText' }
  | { readonly type: 'reloadFile' }
  | {
      readonly type: 'applyFilter';
      readonly query: FilterQuery;
      readonly bucketCount?: number;
    }
  | {
      readonly type: 'fetchRows';
      readonly startIndex: number;
      readonly count: number;
    }
  | {
      readonly type: 'fetchRowDetail';
      readonly entryIndex: number;
    }
  | {
      readonly type: 'setTailMode';
      readonly enabled: boolean;
    }
  | {
      readonly type: 'openSourceLink';
      readonly filePath: string;
      readonly line: number;
      readonly column?: number;
    };

/**
 * Messages sent from the Extension Host to the VS Code Webview UI.
 */
export type HostToWebviewMessage =
  | {
      readonly type: 'fileLoading';
      readonly fileName: string;
      readonly filePath: string;
    }
  | {
      readonly type: 'fileIndexed';
      readonly stats: FileStats;
      readonly levelCounts: LevelCounts;
      readonly histogram: readonly HistogramBucket[];
      readonly totalMatched: number;
    }
  | {
      readonly type: 'filterResult';
      readonly totalMatched: number;
      readonly levelCounts: LevelCounts;
      readonly histogram: readonly HistogramBucket[];
      readonly regexError?: string;
    }
  | {
      readonly type: 'rowsResult';
      readonly startIndex: number;
      readonly rows: readonly LogEntry[];
    }
  | {
      readonly type: 'rowDetailResult';
      readonly detail: LogEntryDetail;
    }
  | {
      readonly type: 'tailModeChanged';
      readonly enabled: boolean;
    }
  | {
      readonly type: 'fileUpdated';
      readonly stats: FileStats;
      readonly levelCounts: LevelCounts;
      readonly filteredLevelCounts: LevelCounts;
      readonly histogram: readonly HistogramBucket[];
      readonly totalMatched: number;
      readonly appendedEntries: number;
      readonly reindexed: boolean;
    }
  | {
      readonly type: 'settingsUpdated';
      readonly settings: LogPrismSettings;
    }
  | {
      readonly type: 'histogramUpdated';
      readonly histogram: readonly HistogramBucket[];
    }
  | {
      readonly type: 'error';
      readonly message: string;
      readonly code?: string;
    };

/**
 * Messages sent from the Extension Host to the Node.js Engine Worker.
 */
export type HostToWorkerMessage =
  | {
      readonly type: 'openFile';
      readonly requestId: string;
      readonly filePath: string;
      readonly bucketCount?: number;
    }
  | {
      readonly type: 'applyFilter';
      readonly requestId: string;
      readonly query: FilterQuery;
      readonly bucketCount?: number;
    }
  | {
      readonly type: 'fetchRows';
      readonly requestId: string;
      readonly startIndex: number;
      readonly count: number;
    }
  | {
      readonly type: 'fetchRowDetail';
      readonly requestId: string;
      readonly entryIndex: number;
    }
  | {
      readonly type: 'setTailMode';
      readonly requestId: string;
      readonly enabled: boolean;
    }
  | {
      readonly type: 'updateSettings';
      readonly settings: LogPrismSettings;
    }
  | { readonly type: 'dispose' };

/**
 * Messages sent from the Node.js Engine Worker to the Extension Host.
 */
export type WorkerToHostMessage =
  | {
      readonly type: 'fileIndexed';
      readonly requestId: string;
      readonly stats: FileStats;
      readonly levelCounts: LevelCounts;
      readonly histogram: readonly HistogramBucket[];
      readonly totalMatched: number;
    }
  | {
      readonly type: 'filterResult';
      readonly requestId: string;
      readonly totalMatched: number;
      readonly levelCounts: LevelCounts;
      readonly histogram: readonly HistogramBucket[];
      readonly regexError?: string;
    }
  | {
      readonly type: 'rowsResult';
      readonly requestId: string;
      readonly startIndex: number;
      readonly rows: readonly LogEntry[];
    }
  | {
      readonly type: 'rowDetailResult';
      readonly requestId: string;
      readonly detail: LogEntryDetail;
    }
  | {
      readonly type: 'tailModeChanged';
      readonly requestId: string;
      readonly enabled: boolean;
    }
  | {
      readonly type: 'fileUpdated';
      readonly stats: FileStats;
      readonly levelCounts: LevelCounts;
      readonly filteredLevelCounts: LevelCounts;
      readonly histogram: readonly HistogramBucket[];
      readonly totalMatched: number;
      readonly appendedEntries: number;
      readonly reindexed: boolean;
    }
  | {
      readonly type: 'histogramUpdated';
      readonly histogram: readonly HistogramBucket[];
    }
  | {
      readonly type: 'error';
      readonly requestId?: string;
      readonly message: string;
      readonly code?: string;
    };

const LOG_LEVEL_SET: ReadonlySet<string> = new Set(LOG_LEVELS);
const LOG_FORMAT_SET: ReadonlySet<string> = new Set(LOG_FORMATS);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNullableFiniteNumber(value: unknown): value is number | null {
  return value === null || isFiniteNumber(value);
}

function isOptionalFiniteNumber(value: unknown): value is number | undefined {
  return value === undefined || isFiniteNumber(value);
}

function isOptionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === 'string';
}

export function isLogLevel(value: unknown): value is LogLevel {
  return typeof value === 'string' && LOG_LEVEL_SET.has(value);
}

export function isLogFormat(value: unknown): value is LogFormat {
  return typeof value === 'string' && LOG_FORMAT_SET.has(value);
}

export function isLogPrismSettings(value: unknown): value is LogPrismSettings {
  if (!isRecord(value)) {
    return false;
  }
  return (
    isFiniteNumber(value['histogramBucketCount']) &&
    isFiniteNumber(value['slowDeltaThresholdMs']) &&
    isFiniteNumber(value['tailPollIntervalMs'])
  );
}

export function isLevelCounts(value: unknown): value is LevelCounts {
  if (!isRecord(value)) {
    return false;
  }
  for (const level of LOG_LEVELS) {
    if (!isFiniteNumber(value[level])) {
      return false;
    }
  }
  return true;
}

export function isFileStats(value: unknown): value is FileStats {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value['filePath'] === 'string' &&
    typeof value['fileName'] === 'string' &&
    isFiniteNumber(value['fileSizeBytes']) &&
    isFiniteNumber(value['totalLines']) &&
    isFiniteNumber(value['totalEntries']) &&
    isFiniteNumber(value['indexedBytes']) &&
    isFiniteNumber(value['loadTimeMs']) &&
    isNullableFiniteNumber(value['minTimestampMs']) &&
    isNullableFiniteNumber(value['maxTimestampMs'])
  );
}

export function isHistogramBucket(value: unknown): value is HistogramBucket {
  if (!isRecord(value)) {
    return false;
  }
  return (
    isFiniteNumber(value['startMs']) &&
    isFiniteNumber(value['endMs']) &&
    isFiniteNumber(value['total']) &&
    isLevelCounts(value['counts'])
  );
}

function isHistogramBucketArray(value: unknown): value is readonly HistogramBucket[] {
  return Array.isArray(value) && value.every(isHistogramBucket);
}

export function isSourceLink(value: unknown): value is SourceLink {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value['filePath'] === 'string' &&
    isFiniteNumber(value['line']) &&
    isOptionalFiniteNumber(value['column']) &&
    typeof value['rawMatch'] === 'string'
  );
}

function isSourceLinkArray(value: unknown): value is readonly SourceLink[] {
  return Array.isArray(value) && value.every(isSourceLink);
}

export function isLogEntry(value: unknown): value is LogEntry {
  if (!isRecord(value)) {
    return false;
  }
  return (
    isFiniteNumber(value['entryIndex']) &&
    isFiniteNumber(value['lineNumber']) &&
    isFiniteNumber(value['lineCount']) &&
    isFiniteNumber(value['byteOffset']) &&
    isFiniteNumber(value['byteLength']) &&
    isNullableFiniteNumber(value['timestampMs']) &&
    isNullableFiniteNumber(value['deltaMs']) &&
    isLogLevel(value['level']) &&
    isLogFormat(value['format']) &&
    typeof value['message'] === 'string' &&
    isOptionalString(value['logger']) &&
    typeof value['isMultiline'] === 'boolean' &&
    typeof value['hasStructuredData'] === 'boolean'
  );
}

function isLogEntryArray(value: unknown): value is readonly LogEntry[] {
  return Array.isArray(value) && value.every(isLogEntry);
}

export function isLogEntryDetail(value: unknown): value is LogEntryDetail {
  if (!isRecord(value)) {
    return false;
  }
  const fields = value['fields'];
  const validFields = fields === null || isRecord(fields);
  return (
    isFiniteNumber(value['entryIndex']) &&
    isFiniteNumber(value['lineNumber']) &&
    isFiniteNumber(value['lineCount']) &&
    isFiniteNumber(value['byteOffset']) &&
    isFiniteNumber(value['byteLength']) &&
    isNullableFiniteNumber(value['timestampMs']) &&
    isLogLevel(value['level']) &&
    isLogFormat(value['format']) &&
    typeof value['message'] === 'string' &&
    isOptionalString(value['logger']) &&
    typeof value['raw'] === 'string' &&
    validFields &&
    isSourceLinkArray(value['sourceLinks'])
  );
}

function isTimeRange(value: unknown): value is TimeRange {
  if (!isRecord(value)) {
    return false;
  }
  return isFiniteNumber(value['startMs']) && isFiniteNumber(value['endMs']);
}

function isSearchQuery(value: unknown): value is SearchQuery {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value['text'] === 'string' &&
    typeof value['isRegex'] === 'boolean' &&
    typeof value['caseSensitive'] === 'boolean'
  );
}

function isFieldFilter(value: unknown): value is FieldFilter {
  if (!isRecord(value)) {
    return false;
  }
  return typeof value['key'] === 'string' && typeof value['value'] === 'string';
}

export function isFilterQuery(value: unknown): value is FilterQuery {
  if (!isRecord(value)) {
    return false;
  }
  const levels = value['levels'];
  if (levels !== undefined && (!Array.isArray(levels) || !levels.every(isLogLevel))) {
    return false;
  }
  const timeRange = value['timeRange'];
  if (timeRange !== undefined && !isTimeRange(timeRange)) {
    return false;
  }
  const search = value['search'];
  if (search !== undefined && !isSearchQuery(search)) {
    return false;
  }
  const fieldFilters = value['fieldFilters'];
  if (
    fieldFilters !== undefined &&
    (!Array.isArray(fieldFilters) || !fieldFilters.every(isFieldFilter))
  ) {
    return false;
  }
  return true;
}

export function isWebviewToHostMessage(value: unknown): value is WebviewToHostMessage {
  if (!isRecord(value)) {
    return false;
  }
  const type = value['type'];
  switch (type) {
    case 'ready':
    case 'openRawText':
    case 'reloadFile':
      return true;
    case 'applyFilter':
      return isFilterQuery(value['query']) && isOptionalFiniteNumber(value['bucketCount']);
    case 'fetchRows':
      return isFiniteNumber(value['startIndex']) && isFiniteNumber(value['count']);
    case 'fetchRowDetail':
      return isFiniteNumber(value['entryIndex']);
    case 'setTailMode':
      return typeof value['enabled'] === 'boolean';
    case 'openSourceLink':
      return (
        typeof value['filePath'] === 'string' &&
        value['filePath'].trim().length > 0 &&
        isFiniteNumber(value['line']) &&
        value['line'] >= 1 &&
        isOptionalFiniteNumber(value['column']) &&
        (value['column'] === undefined || value['column'] >= 1)
      );
    default:
      return false;
  }
}

export function isHostToWebviewMessage(value: unknown): value is HostToWebviewMessage {
  if (!isRecord(value)) {
    return false;
  }
  const type = value['type'];
  switch (type) {
    case 'fileLoading':
      return typeof value['fileName'] === 'string' && typeof value['filePath'] === 'string';
    case 'fileIndexed':
      return (
        isFileStats(value['stats']) &&
        isLevelCounts(value['levelCounts']) &&
        isHistogramBucketArray(value['histogram']) &&
        isFiniteNumber(value['totalMatched'])
      );
    case 'filterResult':
      return (
        isFiniteNumber(value['totalMatched']) &&
        isLevelCounts(value['levelCounts']) &&
        isHistogramBucketArray(value['histogram']) &&
        isOptionalString(value['regexError'])
      );
    case 'rowsResult':
      return isFiniteNumber(value['startIndex']) && isLogEntryArray(value['rows']);
    case 'rowDetailResult':
      return isLogEntryDetail(value['detail']);
    case 'tailModeChanged':
      return typeof value['enabled'] === 'boolean';
    case 'fileUpdated':
      return (
        isFileStats(value['stats']) &&
        isLevelCounts(value['levelCounts']) &&
        isLevelCounts(value['filteredLevelCounts']) &&
        isHistogramBucketArray(value['histogram']) &&
        isFiniteNumber(value['totalMatched']) &&
        isFiniteNumber(value['appendedEntries']) &&
        typeof value['reindexed'] === 'boolean'
      );
    case 'settingsUpdated':
      return isLogPrismSettings(value['settings']);
    case 'histogramUpdated':
      return isHistogramBucketArray(value['histogram']);
    case 'error':
      return typeof value['message'] === 'string' && isOptionalString(value['code']);
    default:
      return false;
  }
}

export function isHostToWorkerMessage(value: unknown): value is HostToWorkerMessage {
  if (!isRecord(value)) {
    return false;
  }
  const type = value['type'];
  switch (type) {
    case 'openFile':
      return (
        typeof value['requestId'] === 'string' &&
        typeof value['filePath'] === 'string' &&
        isOptionalFiniteNumber(value['bucketCount'])
      );
    case 'applyFilter':
      return (
        typeof value['requestId'] === 'string' &&
        isFilterQuery(value['query']) &&
        isOptionalFiniteNumber(value['bucketCount'])
      );
    case 'fetchRows':
      return (
        typeof value['requestId'] === 'string' &&
        isFiniteNumber(value['startIndex']) &&
        isFiniteNumber(value['count'])
      );
    case 'fetchRowDetail':
      return typeof value['requestId'] === 'string' && isFiniteNumber(value['entryIndex']);
    case 'setTailMode':
      return typeof value['requestId'] === 'string' && typeof value['enabled'] === 'boolean';
    case 'updateSettings':
      return isLogPrismSettings(value['settings']);
    case 'dispose':
      return true;
    default:
      return false;
  }
}

export function isWorkerToHostMessage(value: unknown): value is WorkerToHostMessage {
  if (!isRecord(value)) {
    return false;
  }
  const type = value['type'];
  switch (type) {
    case 'fileIndexed':
      return (
        typeof value['requestId'] === 'string' &&
        isFileStats(value['stats']) &&
        isLevelCounts(value['levelCounts']) &&
        isHistogramBucketArray(value['histogram']) &&
        isFiniteNumber(value['totalMatched'])
      );
    case 'filterResult':
      return (
        typeof value['requestId'] === 'string' &&
        isFiniteNumber(value['totalMatched']) &&
        isLevelCounts(value['levelCounts']) &&
        isHistogramBucketArray(value['histogram']) &&
        isOptionalString(value['regexError'])
      );
    case 'rowsResult':
      return (
        typeof value['requestId'] === 'string' &&
        isFiniteNumber(value['startIndex']) &&
        isLogEntryArray(value['rows'])
      );
    case 'rowDetailResult':
      return typeof value['requestId'] === 'string' && isLogEntryDetail(value['detail']);
    case 'tailModeChanged':
      return typeof value['requestId'] === 'string' && typeof value['enabled'] === 'boolean';
    case 'fileUpdated':
      return (
        isFileStats(value['stats']) &&
        isLevelCounts(value['levelCounts']) &&
        isLevelCounts(value['filteredLevelCounts']) &&
        isHistogramBucketArray(value['histogram']) &&
        isFiniteNumber(value['totalMatched']) &&
        isFiniteNumber(value['appendedEntries']) &&
        typeof value['reindexed'] === 'boolean'
      );
    case 'histogramUpdated':
      return isHistogramBucketArray(value['histogram']);
    case 'error':
      return (
        isOptionalString(value['requestId']) &&
        typeof value['message'] === 'string' &&
        isOptionalString(value['code'])
      );
    default:
      return false;
  }
}
