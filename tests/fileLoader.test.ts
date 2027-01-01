import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PREVIEW_LINE_LIMIT, loadFilePreview } from '../src/engine/fileLoader';
import {
  isHostToWebviewMessage,
  isHostToWorkerMessage,
  isWebviewToHostMessage,
  isWorkerToHostMessage,
} from '../src/shared/protocol';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const sampleFixturePath = path.join(currentDir, 'fixtures', 'sample.log');

describe('loadFilePreview', () => {
  it('computes file stats and returns the first 50 preview lines by default', async () => {
    const fileStat = await stat(sampleFixturePath);
    const result = await loadFilePreview(sampleFixturePath);

    expect(result.stats.filePath).toBe(sampleFixturePath);
    expect(result.stats.fileName).toBe('sample.log');
    expect(result.stats.fileSizeBytes).toBe(fileStat.size);
    expect(result.stats.totalLines).toBe(55);
    expect(result.stats.loadTimeMs).toBeGreaterThanOrEqual(0);

    expect(result.previewLines).toHaveLength(DEFAULT_PREVIEW_LINE_LIMIT);
    expect(result.previewTruncated).toBe(true);
    expect(result.previewLines[0]).toEqual({
      lineNumber: 1,
      text: '2026-01-15T08:00:00.001Z INFO  [boot] LogPrism sample service starting version=1.4.2',
    });
    expect(result.previewLines[49]?.lineNumber).toBe(50);
  });

  it('returns all lines without truncation when limit exceeds total lines', async () => {
    const result = await loadFilePreview(sampleFixturePath, 100);

    expect(result.stats.totalLines).toBe(55);
    expect(result.previewLines).toHaveLength(55);
    expect(result.previewTruncated).toBe(false);
    expect(result.previewLines[54]).toEqual({
      lineNumber: 55,
      text: '2026-01-15T08:00:19.250Z INFO  [shutdown] Sample log sequence complete',
    });
  });

  it('handles empty files and CRLF line endings cleanly', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'logprism-test-'));
    try {
      const emptyFile = path.join(tempDir, 'empty.log');
      await writeFile(emptyFile, '', 'utf8');
      const emptyResult = await loadFilePreview(emptyFile);
      expect(emptyResult.stats.fileSizeBytes).toBe(0);
      expect(emptyResult.stats.totalLines).toBe(0);
      expect(emptyResult.previewLines).toEqual([]);
      expect(emptyResult.previewTruncated).toBe(false);

      const crlfFile = path.join(tempDir, 'windows.log');
      await writeFile(crlfFile, 'line one\r\nline two\r\n', 'utf8');
      const crlfResult = await loadFilePreview(crlfFile);
      expect(crlfResult.stats.totalLines).toBe(2);
      expect(crlfResult.previewLines).toEqual([
        { lineNumber: 1, text: 'line one' },
        { lineNumber: 2, text: 'line two' },
      ]);
      expect(crlfResult.previewTruncated).toBe(false);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});

describe('protocol type guards', () => {
  it('validates typed messages across boundaries without unsafe casts', () => {
    expect(isWebviewToHostMessage({ type: 'ready' })).toBe(true);
    expect(isWebviewToHostMessage({ type: 'openRawText' })).toBe(true);
    expect(isWebviewToHostMessage({ type: 'unknown' })).toBe(false);

    expect(
      isHostToWorkerMessage({ type: 'openFile', requestId: 'req-1', filePath: '/tmp/a.log' }),
    ).toBe(true);
    expect(isHostToWorkerMessage({ type: 'openFile', requestId: 123 })).toBe(false);

    expect(
      isWorkerToHostMessage({
        type: 'error',
        requestId: 'req-1',
        message: 'File not found',
        code: 'ENOENT',
      }),
    ).toBe(true);

    expect(
      isHostToWebviewMessage({
        type: 'fileLoading',
        fileName: 'sample.log',
        filePath: sampleFixturePath,
      }),
    ).toBe(true);
    expect(isHostToWebviewMessage(null)).toBe(false);
  });

  it('validates complete fileOpened and fileLoaded payloads produced by loadFilePreview', async () => {
    const loaded = await loadFilePreview(sampleFixturePath);
    const workerMessage: unknown = {
      type: 'fileOpened',
      requestId: 'req-42',
      stats: loaded.stats,
      previewLines: loaded.previewLines,
      previewTruncated: loaded.previewTruncated,
    };
    const webviewMessage: unknown = {
      type: 'fileLoaded',
      stats: loaded.stats,
      previewLines: loaded.previewLines,
      previewTruncated: loaded.previewTruncated,
    };

    expect(isWorkerToHostMessage(workerMessage)).toBe(true);
    expect(isHostToWebviewMessage(webviewMessage)).toBe(true);
  });
});
