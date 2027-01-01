import { appendFile, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LogIndexer } from '../src/engine/indexer';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const sampleFixturePath = path.join(currentDir, 'fixtures', 'sample.log');

describe('LogIndexer', () => {
  it('streams sample.log with accurate byte offsets, level counts, and lazy hydration', async () => {
    const fileStat = await stat(sampleFixturePath);
    const indexer = new LogIndexer(sampleFixturePath);
    const stats = await indexer.index();

    expect(stats.filePath).toBe(sampleFixturePath);
    expect(stats.fileName).toBe('sample.log');
    expect(stats.fileSizeBytes).toBe(fileStat.size);
    expect(stats.indexedBytes).toBe(fileStat.size);
    expect(stats.totalLines).toBe(55);
    expect(stats.totalEntries).toBe(55);
    expect(stats.minTimestampMs).toBe(Date.parse('2026-01-15T08:00:00.001Z'));
    expect(stats.maxTimestampMs).toBe(Date.parse('2026-01-15T08:00:19.250Z'));

    const counts = indexer.getLevelCounts();
    expect(counts.fatal).toBe(1);
    expect(counts.error).toBe(3);
    expect(counts.trace).toBe(2);

    const rows = await indexer.readEntrySlice([0, 11, 54]);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      entryIndex: 0,
      lineNumber: 1,
      level: 'info',
      logger: 'boot',
      message: 'LogPrism sample service starting version=1.4.2',
      deltaMs: null,
    });
    expect(rows[1]).toMatchObject({
      entryIndex: 11,
      lineNumber: 12,
      level: 'error',
      logger: 'db',
    });
    expect(rows[2]).toMatchObject({
      entryIndex: 54,
      lineNumber: 55,
      level: 'info',
      logger: 'shutdown',
    });
  });

  it('handles tiny chunk sizes, multi-byte UTF-8 boundaries, and CRLF splits without corruption', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'logprism-utf8-test-'));
    try {
      const utf8LogPath = path.join(tempDir, 'utf8-crlf.log');
      const lines = [
        '2026-01-15T08:00:00.000Z INFO  [i18n] Euro price €42.50 — café naïve',
        '2026-01-15T08:00:01.000Z WARN  [i18n] 日本語ログテスト 🚀🔥✨',
        '2026-01-15T08:00:02.000Z ERROR [i18n] Final line without trailing newline 中文🎉',
      ];
      await writeFile(utf8LogPath, lines.join('\r\n'), 'utf8');

      // Use tiny prime chunk sizes (17 & 23 bytes) to force splits inside multi-byte chars and CRLF
      for (const chunkSize of [17, 23, 64]) {
        const indexer = new LogIndexer(utf8LogPath, { chunkSize });
        const stats = await indexer.index();

        expect(stats.totalLines).toBe(3);
        expect(stats.totalEntries).toBe(3);

        const rows = await indexer.readEntrySlice([0, 1, 2]);
        expect(rows[0]?.message).toBe('Euro price €42.50 — café naïve');
        expect(rows[1]?.message).toBe('日本語ログテスト 🚀🔥✨');
        expect(rows[2]?.message).toBe('Final line without trailing newline 中文🎉');
      }
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('handles empty files cleanly', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'logprism-empty-test-'));
    try {
      const emptyPath = path.join(tempDir, 'empty.log');
      await writeFile(emptyPath, '', 'utf8');

      const indexer = new LogIndexer(emptyPath);
      const stats = await indexer.index();
      expect(stats.fileSizeBytes).toBe(0);
      expect(stats.totalLines).toBe(0);
      expect(stats.totalEntries).toBe(0);
      expect(stats.minTimestampMs).toBeNull();
      expect(stats.maxTimestampMs).toBeNull();
      expect(await indexer.readEntrySlice([0])).toEqual([]);
      expect(await indexer.readEntryDetail(0)).toBeNull();
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('supports incremental appendFromOffset, partial-line completion, and truncation re-index', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'logprism-tail-test-'));
    try {
      const logPath = path.join(tempDir, 'live.log');
      await writeFile(
        logPath,
        [
          '2026-01-15T12:00:00.000Z INFO [srv] Line one',
          '2026-01-15T12:00:01.000Z WARN [srv] Partial',
        ].join('\n'),
        'utf8',
      );

      const indexer = new LogIndexer(logPath, { chunkSize: 32 });
      const initial = await indexer.index();
      expect(initial.totalEntries).toBe(2);

      // No change -> changed=false
      const noop = await indexer.appendFromOffset();
      expect(noop.changed).toBe(false);
      expect(noop.appendedEntries).toBe(0);

      // Complete partial line + add a new error line + stack trace continuation
      await appendFile(
        logPath,
        ' message completed\n2026-01-15T12:00:02.000Z ERROR [srv] Boom\n    at main (src/app.ts:10:2)\n',
        'utf8',
      );
      const appended = await indexer.appendFromOffset();
      expect(appended.changed).toBe(true);
      expect(appended.reindexed).toBe(false);
      expect(appended.appendedEntries).toBe(1);
      expect(appended.stats.totalEntries).toBe(3);
      expect(appended.stats.totalLines).toBe(4);

      const rows = await indexer.readEntrySlice([1, 2]);
      expect(rows[0]?.message).toBe('Partial message completed');
      expect(rows[1]).toMatchObject({
        level: 'error',
        isMultiline: true,
        lineCount: 2,
      });

      // Truncate / rotate file -> clean re-index
      await writeFile(logPath, '2026-01-15T12:05:00.000Z INFO [srv] Rotated log\n', 'utf8');
      const rotated = await indexer.appendFromOffset();
      expect(rotated.changed).toBe(true);
      expect(rotated.reindexed).toBe(true);
      expect(rotated.stats.totalEntries).toBe(1);
      expect(rotated.stats.totalLines).toBe(1);
      const rotatedRows = await indexer.readEntrySlice([0]);
      expect(rotatedRows[0]?.message).toBe('Rotated log');
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('indexes 100,000 synthetic log lines quickly and accurately', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'logprism-bench-test-'));
    try {
      const benchPath = path.join(tempDir, 'synthetic-100k.log');
      const totalLines = 100_000;
      const levels = ['INFO', 'DEBUG', 'INFO', 'WARN', 'ERROR'] as const;
      const baseMs = Date.UTC(2026, 0, 15, 0, 0, 0, 0);

      const chunks: string[] = [];
      let buffer: string[] = [];
      for (let i = 0; i < totalLines; i += 1) {
        const ts = new Date(baseMs + i * 10).toISOString();
        const lvl = levels[i % levels.length] ?? 'INFO';
        buffer.push(`${ts} ${lvl} [worker] Processed synthetic event seq=${i} status=200`);
        if (buffer.length === 5000) {
          chunks.push(`${buffer.join('\n')}\n`);
          buffer = [];
        }
      }
      if (buffer.length > 0) {
        chunks.push(`${buffer.join('\n')}\n`);
      }
      await writeFile(benchPath, chunks.join(''), 'utf8');

      const indexer = new LogIndexer(benchPath);
      const started = performance.now();
      const stats = await indexer.index();
      const elapsedMs = performance.now() - started;

      expect(stats.totalLines).toBe(totalLines);
      expect(stats.totalEntries).toBe(totalLines);
      expect(indexer.getLevelCounts()).toEqual({
        trace: 0,
        debug: 20_000,
        info: 40_000,
        warn: 20_000,
        error: 20_000,
        fatal: 0,
        unknown: 0,
      });
      // Generous upper bound for CI stability while verifying fast throughput
      expect(elapsedMs).toBeLessThan(5000);

      // Verify random-access hydration near the end of the 100k-line file
      const tailRows = await indexer.readEntrySlice([99_998, 99_999]);
      expect(tailRows[0]?.lineNumber).toBe(99_999);
      expect(tailRows[1]?.lineNumber).toBe(100_000);
      expect(tailRows[1]?.message).toContain('seq=99999');
      expect(tailRows[1]?.deltaMs).toBe(10);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});
