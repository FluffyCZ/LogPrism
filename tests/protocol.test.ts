import { describe, expect, it } from 'vitest';
import {
  isHostToWebviewMessage,
  isHostToWorkerMessage,
  isLogPrismSettings,
  isWebviewToHostMessage,
  isWorkerToHostMessage,
} from '../src/shared/protocol';
import {
  createEmptyLevelCounts,
  DEFAULT_LOGPRISM_SETTINGS,
  normalizeLogPrismSettings,
} from '../src/shared/types';

describe('protocol runtime type guards', () => {
  const sampleStats = {
    filePath: '/tmp/sample.log',
    fileName: 'sample.log',
    fileSizeBytes: 1024,
    totalLines: 20,
    totalEntries: 15,
    indexedBytes: 1024,
    loadTimeMs: 1.5,
    minTimestampMs: 1700000000000,
    maxTimestampMs: 1700000010000,
  };

  const sampleLevelCounts = {
    ...createEmptyLevelCounts(),
    info: 10,
    error: 5,
  };

  const sampleHistogram = [
    {
      startMs: 1700000000000,
      endMs: 1700000010000,
      total: 15,
      counts: sampleLevelCounts,
    },
  ];

  const sampleEntry = {
    entryIndex: 0,
    lineNumber: 1,
    lineCount: 1,
    byteOffset: 0,
    byteLength: 64,
    timestampMs: 1700000000000,
    deltaMs: null,
    level: 'info',
    format: 'plaintext',
    message: 'Boot complete',
    logger: 'boot',
    isMultiline: false,
    hasStructuredData: false,
  };

  const sampleDetail = {
    entryIndex: 0,
    lineNumber: 1,
    lineCount: 3,
    byteOffset: 0,
    byteLength: 140,
    timestampMs: 1700000000000,
    level: 'error',
    format: 'plaintext',
    message: 'Unhandled exception',
    raw: 'Unhandled exception\n  at app (src/index.ts:12:4)',
    fields: null,
    sourceLinks: [
      {
        filePath: 'src/index.ts',
        line: 12,
        column: 4,
        rawMatch: 'src/index.ts:12:4',
      },
    ],
  };

  it('validates WebviewToHostMessage variants', () => {
    expect(isWebviewToHostMessage({ type: 'ready' })).toBe(true);
    expect(isWebviewToHostMessage({ type: 'openRawText' })).toBe(true);
    expect(isWebviewToHostMessage({ type: 'reloadFile' })).toBe(true);
    expect(
      isWebviewToHostMessage({
        type: 'applyFilter',
        query: {
          levels: ['error', 'fatal'],
          timeRange: { startMs: 1000, endMs: 2000 },
          search: { text: 'timeout', isRegex: true, caseSensitive: false },
          fieldFilters: [{ key: 'service', value: 'billing' }],
        },
        bucketCount: 80,
      }),
    ).toBe(true);
    expect(isWebviewToHostMessage({ type: 'fetchRows', startIndex: 0, count: 50 })).toBe(true);
    expect(isWebviewToHostMessage({ type: 'fetchRowDetail', entryIndex: 4 })).toBe(true);
    expect(isWebviewToHostMessage({ type: 'setTailMode', enabled: true })).toBe(true);
    expect(
      isWebviewToHostMessage({
        type: 'openSourceLink',
        filePath: 'src/app.ts',
        line: 42,
      }),
    ).toBe(true);
    expect(
      isWebviewToHostMessage({
        type: 'openSourceLink',
        filePath: '/workspace/src/app.ts',
        line: 42,
        column: 7,
      }),
    ).toBe(true);

    expect(isWebviewToHostMessage({ type: 'unknown' })).toBe(false);
    expect(isWebviewToHostMessage({ type: 'fetchRows', startIndex: '0', count: 50 })).toBe(false);
    expect(
      isWebviewToHostMessage({
        type: 'openSourceLink',
        filePath: '   ',
        line: 42,
      }),
    ).toBe(false);
    expect(
      isWebviewToHostMessage({
        type: 'openSourceLink',
        filePath: 'src/app.ts',
        line: 0,
      }),
    ).toBe(false);
    expect(
      isWebviewToHostMessage({
        type: 'openSourceLink',
        filePath: 'src/app.ts',
        line: 10,
        column: 0,
      }),
    ).toBe(false);
    expect(
      isWebviewToHostMessage({
        type: 'openSourceLink',
        filePath: 'src/app.ts',
        line: '10',
      }),
    ).toBe(false);
    expect(
      isWebviewToHostMessage({
        type: 'applyFilter',
        query: { levels: ['not-a-level'] },
      }),
    ).toBe(false);
    expect(isWebviewToHostMessage(null)).toBe(false);
  });

  it('validates HostToWorkerMessage variants', () => {
    expect(
      isHostToWorkerMessage({
        type: 'openFile',
        requestId: 'req-1',
        filePath: '/tmp/app.log',
        bucketCount: 60,
      }),
    ).toBe(true);
    expect(
      isHostToWorkerMessage({
        type: 'applyFilter',
        requestId: 'req-2',
        query: {},
      }),
    ).toBe(true);
    expect(
      isHostToWorkerMessage({
        type: 'fetchRows',
        requestId: 'req-3',
        startIndex: 10,
        count: 50,
      }),
    ).toBe(true);
    expect(
      isHostToWorkerMessage({
        type: 'fetchRowDetail',
        requestId: 'req-4',
        entryIndex: 2,
      }),
    ).toBe(true);
    expect(
      isHostToWorkerMessage({
        type: 'setTailMode',
        requestId: 'req-5',
        enabled: false,
      }),
    ).toBe(true);
    expect(
      isHostToWorkerMessage({
        type: 'updateSettings',
        settings: DEFAULT_LOGPRISM_SETTINGS,
      }),
    ).toBe(true);
    expect(isHostToWorkerMessage({ type: 'dispose' })).toBe(true);

    expect(isHostToWorkerMessage({ type: 'openFile', requestId: 123 })).toBe(false);
    expect(isHostToWorkerMessage({ type: 'setTailMode', requestId: 'req-5', enabled: 'yes' })).toBe(
      false,
    );
    expect(
      isHostToWorkerMessage({
        type: 'updateSettings',
        settings: { histogramBucketCount: '80' },
      }),
    ).toBe(false);
  });

  it('validates and normalizes LogPrismSettings', () => {
    expect(isLogPrismSettings(DEFAULT_LOGPRISM_SETTINGS)).toBe(true);
    expect(isLogPrismSettings({ histogramBucketCount: 80 })).toBe(false);

    expect(normalizeLogPrismSettings()).toEqual(DEFAULT_LOGPRISM_SETTINGS);
    expect(
      normalizeLogPrismSettings({
        histogramBucketCount: 5,
        slowDeltaThresholdMs: 10,
        tailPollIntervalMs: 99999,
      }),
    ).toEqual({
      histogramBucketCount: 20,
      slowDeltaThresholdMs: 50,
      tailPollIntervalMs: 10000,
    });
    expect(
      normalizeLogPrismSettings({
        histogramBucketCount: 500,
        slowDeltaThresholdMs: 250.9,
        tailPollIntervalMs: 50,
      }),
    ).toEqual({
      histogramBucketCount: 200,
      slowDeltaThresholdMs: 250,
      tailPollIntervalMs: 200,
    });
  });

  it('validates WorkerToHostMessage and HostToWebviewMessage variants', () => {
    expect(
      isWorkerToHostMessage({
        type: 'fileIndexed',
        requestId: 'req-1',
        stats: sampleStats,
        levelCounts: sampleLevelCounts,
        histogram: sampleHistogram,
        totalMatched: 15,
      }),
    ).toBe(true);

    expect(
      isWorkerToHostMessage({
        type: 'filterResult',
        requestId: 'req-2',
        totalMatched: 0,
        levelCounts: createEmptyLevelCounts(),
        histogram: [],
        regexError: 'Invalid regular expression',
      }),
    ).toBe(true);

    expect(
      isWorkerToHostMessage({
        type: 'rowsResult',
        requestId: 'req-3',
        startIndex: 0,
        rows: [sampleEntry],
      }),
    ).toBe(true);

    expect(
      isWorkerToHostMessage({
        type: 'rowDetailResult',
        requestId: 'req-4',
        detail: sampleDetail,
      }),
    ).toBe(true);

    expect(
      isWorkerToHostMessage({
        type: 'tailModeChanged',
        requestId: 'req-5',
        enabled: true,
      }),
    ).toBe(true);

    expect(
      isWorkerToHostMessage({
        type: 'fileUpdated',
        stats: sampleStats,
        levelCounts: sampleLevelCounts,
        filteredLevelCounts: sampleLevelCounts,
        histogram: sampleHistogram,
        totalMatched: 15,
        appendedEntries: 2,
        reindexed: false,
      }),
    ).toBe(true);

    expect(
      isWorkerToHostMessage({
        type: 'error',
        requestId: 'req-1',
        message: 'ENOENT',
        code: 'ENOENT',
      }),
    ).toBe(true);

    expect(
      isHostToWebviewMessage({
        type: 'fileLoading',
        fileName: 'sample.log',
        filePath: '/tmp/sample.log',
      }),
    ).toBe(true);

    expect(
      isHostToWebviewMessage({
        type: 'fileIndexed',
        stats: sampleStats,
        levelCounts: sampleLevelCounts,
        histogram: sampleHistogram,
        totalMatched: 15,
      }),
    ).toBe(true);

    expect(
      isHostToWebviewMessage({
        type: 'rowsResult',
        startIndex: 0,
        rows: [sampleEntry],
      }),
    ).toBe(true);

    expect(
      isHostToWebviewMessage({
        type: 'rowDetailResult',
        detail: sampleDetail,
      }),
    ).toBe(true);

    expect(
      isHostToWebviewMessage({
        type: 'fileUpdated',
        stats: sampleStats,
        levelCounts: sampleLevelCounts,
        filteredLevelCounts: sampleLevelCounts,
        histogram: sampleHistogram,
        totalMatched: 15,
        appendedEntries: 1,
        reindexed: false,
      }),
    ).toBe(true);

    expect(
      isWorkerToHostMessage({
        type: 'histogramUpdated',
        histogram: sampleHistogram,
      }),
    ).toBe(true);

    expect(
      isHostToWebviewMessage({
        type: 'settingsUpdated',
        settings: DEFAULT_LOGPRISM_SETTINGS,
      }),
    ).toBe(true);

    expect(
      isHostToWebviewMessage({
        type: 'histogramUpdated',
        histogram: sampleHistogram,
      }),
    ).toBe(true);

    // Reject malformed payloads
    expect(isHostToWebviewMessage({ type: 'rowsResult', startIndex: 0, rows: [{}] })).toBe(false);
    expect(isHostToWebviewMessage({ type: 'settingsUpdated', settings: null })).toBe(false);
    expect(isWorkerToHostMessage({ type: 'fileIndexed', requestId: 'req-1', stats: {} })).toBe(
      false,
    );
  });
});
