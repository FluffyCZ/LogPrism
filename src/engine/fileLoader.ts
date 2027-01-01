import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import type { FileStats, PreviewLine } from '../shared/types';

export const DEFAULT_PREVIEW_LINE_LIMIT = 50;

export interface FileLoadResult {
  readonly stats: FileStats;
  readonly previewLines: readonly PreviewLine[];
  readonly previewTruncated: boolean;
}

/**
 * Splits UTF-8 file text into logical lines while stripping CR characters
 * and ignoring a single trailing newline at EOF.
 */
function splitLines(content: string): readonly string[] {
  if (content.length === 0) {
    return [];
  }

  const normalized = content.endsWith('\n')
    ? content.slice(0, content.endsWith('\r\n') ? -2 : -1)
    : content;

  if (normalized.length === 0) {
    return [''];
  }

  const rawLines = normalized.split('\n');
  return rawLines.map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
}

/**
 * Reads a log file via fs/promises, computes basic file statistics,
 * and returns up to `previewLineLimit` initial raw lines.
 */
export async function loadFilePreview(
  filePath: string,
  previewLineLimit: number = DEFAULT_PREVIEW_LINE_LIMIT,
): Promise<FileLoadResult> {
  const safeLimit = Math.max(0, Math.floor(previewLineLimit));
  const startedAt = performance.now();

  const [fileStat, content] = await Promise.all([stat(filePath), readFile(filePath, 'utf8')]);

  const lines = splitLines(content);
  const totalLines = lines.length;
  const previewCount = Math.min(totalLines, safeLimit);

  const previewLines: PreviewLine[] = [];
  for (let index = 0; index < previewCount; index += 1) {
    const text = lines[index];
    if (text !== undefined) {
      previewLines.push({
        lineNumber: index + 1,
        text,
      });
    }
  }

  const loadTimeMs = Math.round((performance.now() - startedAt) * 100) / 100;

  return {
    stats: {
      filePath,
      fileName: path.basename(filePath),
      fileSizeBytes: fileStat.size,
      totalLines,
      loadTimeMs,
    },
    previewLines,
    previewTruncated: totalLines > previewCount,
  };
}
