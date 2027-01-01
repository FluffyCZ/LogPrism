import { LOG_LEVELS, type LogLevel } from '../../shared/types';

export const LEVEL_CODE_TRACE = 0;
export const LEVEL_CODE_DEBUG = 1;
export const LEVEL_CODE_INFO = 2;
export const LEVEL_CODE_WARN = 3;
export const LEVEL_CODE_ERROR = 4;
export const LEVEL_CODE_FATAL = 5;
export const LEVEL_CODE_UNKNOWN = 6;

const LEVEL_TO_CODE_MAP: Readonly<Record<LogLevel, number>> = {
  trace: LEVEL_CODE_TRACE,
  debug: LEVEL_CODE_DEBUG,
  info: LEVEL_CODE_INFO,
  warn: LEVEL_CODE_WARN,
  error: LEVEL_CODE_ERROR,
  fatal: LEVEL_CODE_FATAL,
  unknown: LEVEL_CODE_UNKNOWN,
};

const STRING_TO_LEVEL: ReadonlyMap<string, LogLevel> = new Map([
  ['trace', 'trace'],
  ['trc', 'trace'],
  ['verbose', 'trace'],
  ['finest', 'trace'],
  ['finer', 'trace'],
  ['debug', 'debug'],
  ['dbg', 'debug'],
  ['fine', 'debug'],
  ['info', 'info'],
  ['inf', 'info'],
  ['information', 'info'],
  ['notice', 'info'],
  ['warn', 'warn'],
  ['wrn', 'warn'],
  ['warning', 'warn'],
  ['error', 'error'],
  ['err', 'error'],
  ['severe', 'error'],
  ['fatal', 'fatal'],
  ['ftl', 'fatal'],
  ['crit', 'fatal'],
  ['critical', 'fatal'],
  ['panic', 'fatal'],
  ['alert', 'fatal'],
  ['emerg', 'fatal'],
  ['emergency', 'fatal'],
]);

export function codeFromLevel(level: LogLevel): number {
  return LEVEL_TO_CODE_MAP[level];
}

export function levelFromCode(code: number): LogLevel {
  return LOG_LEVELS[code] ?? 'unknown';
}

/**
 * Maps numeric Pino/Bunyan log levels to canonical LogLevel values.
 * Standard mapping: 10=trace, 20=debug, 30=info, 40=warn, 50=error, 60=fatal.
 */
export function normalizeNumericLevel(value: number): LogLevel {
  if (!Number.isFinite(value)) {
    return 'unknown';
  }
  if (value <= 15) {
    return 'trace';
  }
  if (value <= 25) {
    return 'debug';
  }
  if (value <= 35) {
    return 'info';
  }
  if (value <= 45) {
    return 'warn';
  }
  if (value <= 55) {
    return 'error';
  }
  return 'fatal';
}

export function normalizeLevel(value: unknown): LogLevel {
  if (typeof value === 'number') {
    return normalizeNumericLevel(value);
  }
  if (typeof value !== 'string') {
    return 'unknown';
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return 'unknown';
  }

  const direct = STRING_TO_LEVEL.get(trimmed.toLowerCase());
  if (direct !== undefined) {
    return direct;
  }

  // Handle numeric Pino/Bunyan level encoded as a string (e.g. "30" or "50").
  if (/^\d{1,3}$/.test(trimmed)) {
    const parsed = Number(trimmed);
    if (parsed >= 10 && parsed <= 100) {
      return normalizeNumericLevel(parsed);
    }
  }

  return 'unknown';
}
