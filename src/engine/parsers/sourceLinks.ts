import type { SourceLink } from '../../shared/types';

// Python traceback: File "path/to/file.py", line 42
const PYTHON_LINK_REGEX = /File "([^"\r\n]+)", line (\d+)/g;

// C# / .NET stack frame: in C:\path\File.cs:line 42  OR  in /app/File.cs:line 42
const CSHARP_LINK_REGEX =
  /\bin\s+((?:[A-Za-z]:)?[^\s:\r\n]+\.[A-Za-z][A-Za-z0-9]{0,9}):line\s+(\d+)/g;

// Java / Kotlin stack frame: at pkg.Class.method(FileName.java:84)
const JAVA_LINK_REGEX =
  /\bat\s+[\w.$<>/-]+\(([A-Za-z0-9_$-]+\.(?:java|kt|kts|scala|groovy)):(\d+)\)/g;

// Generic & Node/TS/JS file:line[:col] (supports Windows drive, POSIX abs, relative, and file://)
const GENERIC_LINK_REGEX =
  /(?:^|[\s(["'=,])(?:file:\/\/\/?)?((?:[A-Za-z]:[\\/]|[\\/]|(?:\.\.?[\\/])|(?:[A-Za-z0-9_.-]+[\\/]))?[A-Za-z0-9_./\\-]+\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs|py|java|kt|kts|cs|go|rs|rb|php|cpp|cc|cxx|c|h|hpp|swift|scala|svelte|vue|json|yaml|yml|sql|sh)):(\d+)(?::(\d+))?(?=$|[\s)\]"',;])/g;

interface IndexedMatch {
  readonly index: number;
  readonly link: SourceLink;
}

function isInsideUrl(text: string, matchStart: number): boolean {
  const prefixStart = Math.max(0, matchStart - 12);
  const prefix = text.slice(prefixStart, matchStart + 1);
  return /https?:\/\/$|wss?:\/\/$/i.test(prefix);
}

function normalizeFilePath(rawPath: string): string {
  // Normalize Windows file:///C:/... leading slash if present
  if (/^\/[A-Za-z]:[\\/]/.test(rawPath)) {
    return rawPath.slice(1);
  }
  return rawPath;
}

/**
 * Extracts deduplicated clickable source code locations from a raw log entry (including stack traces).
 * Intended to be invoked lazily during row detail hydration rather than during initial indexing.
 */
export function extractSourceLinks(rawText: string): readonly SourceLink[] {
  const candidates: IndexedMatch[] = [];

  for (const match of rawText.matchAll(PYTHON_LINK_REGEX)) {
    const filePath = match[1];
    const lineStr = match[2];
    if (filePath === undefined || lineStr === undefined) {
      continue;
    }
    const line = Number(lineStr);
    if (line > 0) {
      candidates.push({
        index: match.index ?? 0,
        link: {
          filePath: normalizeFilePath(filePath),
          line,
          rawMatch: match[0],
        },
      });
    }
  }

  for (const match of rawText.matchAll(CSHARP_LINK_REGEX)) {
    const filePath = match[1];
    const lineStr = match[2];
    if (filePath === undefined || lineStr === undefined) {
      continue;
    }
    const line = Number(lineStr);
    if (line > 0) {
      candidates.push({
        index: match.index ?? 0,
        link: {
          filePath: normalizeFilePath(filePath),
          line,
          rawMatch: match[0],
        },
      });
    }
  }

  for (const match of rawText.matchAll(JAVA_LINK_REGEX)) {
    const filePath = match[1];
    const lineStr = match[2];
    if (filePath === undefined || lineStr === undefined) {
      continue;
    }
    const line = Number(lineStr);
    if (line > 0) {
      candidates.push({
        index: match.index ?? 0,
        link: {
          filePath,
          line,
          rawMatch: `${filePath}:${lineStr}`,
        },
      });
    }
  }

  for (const match of rawText.matchAll(GENERIC_LINK_REGEX)) {
    const filePath = match[1];
    const lineStr = match[2];
    const colStr = match[3];
    const matchIndex = match.index ?? 0;
    if (filePath === undefined || lineStr === undefined) {
      continue;
    }
    if (isInsideUrl(rawText, matchIndex)) {
      continue;
    }
    const line = Number(lineStr);
    if (line <= 0) {
      continue;
    }
    const column = colStr !== undefined ? Number(colStr) : undefined;
    const rawMatch =
      column !== undefined ? `${filePath}:${lineStr}:${colStr}` : `${filePath}:${lineStr}`;

    candidates.push({
      index: matchIndex,
      link: {
        filePath: normalizeFilePath(filePath),
        line,
        ...(column !== undefined && column > 0 ? { column } : {}),
        rawMatch,
      },
    });
  }

  candidates.sort((a, b) => a.index - b.index);

  const seen = new Set<string>();
  const result: SourceLink[] = [];
  for (const candidate of candidates) {
    const { filePath, line, column } = candidate.link;
    const key = `${filePath}|${line}|${column ?? ''}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(candidate.link);
  }

  return result;
}
