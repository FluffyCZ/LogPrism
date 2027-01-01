/**
 * Core domain types shared across the Engine, Extension Host, and Webview.
 * Must remain strictly environment-agnostic (no vscode, Node, or DOM imports).
 */

export const LOG_LEVELS = ['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'unknown'] as const;

export type LogLevel = (typeof LOG_LEVELS)[number];

export interface LogEntry {
  readonly lineNumber: number;
  readonly byteOffset: number;
  readonly byteLength: number;
  readonly timestamp: number | null;
  readonly level: LogLevel;
  readonly message: string;
  readonly raw: string;
  readonly fields?: Readonly<Record<string, unknown>>;
}

export interface HistogramBucket {
  readonly startTime: number;
  readonly endTime: number;
  readonly totalCount: number;
  readonly levelCounts: Readonly<Record<LogLevel, number>>;
}

export interface FilterQuery {
  readonly search: string;
  readonly isRegex: boolean;
  readonly caseSensitive: boolean;
  readonly levels: readonly LogLevel[];
  readonly startTime: number | null;
  readonly endTime: number | null;
}

export interface FileStats {
  readonly filePath: string;
  readonly fileName: string;
  readonly fileSizeBytes: number;
  readonly totalLines: number;
  readonly loadTimeMs: number;
}

export interface PreviewLine {
  readonly lineNumber: number;
  readonly text: string;
}
