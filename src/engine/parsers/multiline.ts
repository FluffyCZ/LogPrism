import type { LogLevel } from '../../shared/types';

export interface FoldContext {
  readonly hasPreviousEntry: boolean;
  readonly previousLevel: LogLevel;
  readonly previousIsMultiline: boolean;
  readonly openJsonBraceDepth: number;
}

const TRACEBACK_PREFIX = 'Traceback (most recent call last):';
const PYTHON_FILE_LINE_REGEX = /^File "[^"]+", line \d+/;
const CAUSED_BY_REGEX = /^(?:Caused by|Suppressed):/;
const STACK_MORE_REGEX = /^\.\.\.\s+\d+\s+(?:more|common frames)/;
const CHAINED_EXCEPTION_REGEX =
  /^(?:During handling of the above exception|The above exception was the direct cause|--- End of )/;
const EXCEPTION_SUMMARY_REGEX =
  /^[A-Za-z_][\w.$]*(?:Error|Exception|Throwable|Fault|Panic)(?::|\s|$)/;

/**
 * Computes the net JSON brace depth change across a line while ignoring braces inside quoted strings.
 */
export function computeNextJsonBraceDepth(line: string, currentDepth: number): number {
  const trimmed = line.trim();
  if (currentDepth === 0) {
    // Only enter multiline JSON mode when a line opens a JSON object without closing it on the same line
    if (trimmed.length === 0 || (trimmed.charCodeAt(0) !== 123 && !trimmed.endsWith('{'))) {
      return 0;
    }
  }

  let depth = currentDepth;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < line.length; i += 1) {
    const code = line.charCodeAt(i);
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (code === 92) {
        escaped = true;
      } else if (code === 34) {
        inString = false;
      }
      continue;
    }

    if (code === 34) {
      inString = true;
    } else if (code === 123) {
      depth += 1;
    } else if (code === 125) {
      depth = Math.max(0, depth - 1);
    }
  }

  return depth;
}

/**
 * Determines whether a raw line (already known to lack a leading timestamp, leading level,
 * standalone JSONL object, or logfmt header) should fold into the previous logical entry.
 */
export function isContinuationLine(line: string, context: FoldContext): boolean {
  if (!context.hasPreviousEntry) {
    return false;
  }

  if (context.openJsonBraceDepth > 0) {
    return true;
  }

  if (line.length === 0) {
    return false;
  }

  const firstCode = line.charCodeAt(0);
  // Indented continuation line (space or tab)
  if (firstCode === 32 || firstCode === 9) {
    return true;
  }

  // Raw JSON closing continuation line (`}`, `},`, `]`, `],`)
  if (firstCode === 125 || firstCode === 93) {
    return true;
  }

  // Unindented stack frames (`at ...`)
  if (line.startsWith('at ')) {
    return true;
  }

  if (line.startsWith(TRACEBACK_PREFIX)) {
    return true;
  }

  if (PYTHON_FILE_LINE_REGEX.test(line)) {
    return true;
  }

  if (CAUSED_BY_REGEX.test(line)) {
    return true;
  }

  if (STACK_MORE_REGEX.test(line)) {
    return true;
  }

  if (CHAINED_EXCEPTION_REGEX.test(line)) {
    return true;
  }

  // Exception class summary line (e.g., `ValueError: ...`, `java.lang.RuntimeException: ...`)
  // following an error/fatal entry or an already-multiline stack trace.
  if (
    (context.previousIsMultiline ||
      context.previousLevel === 'error' ||
      context.previousLevel === 'fatal') &&
    EXCEPTION_SUMMARY_REGEX.test(line)
  ) {
    return true;
  }

  return false;
}
