import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LogEngineSession } from '../src/engine/session';
import type { WorkerToHostMessage } from '../src/shared/protocol';

describe('LogEngineSession RPC & live tailing', () => {
  it('handles openFile, applyFilter, fetchRows, fetchRowDetail, and invalid regex cleanly', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'logprism-session-test-'));
    const messages: WorkerToHostMessage[] = [];
    const session = new LogEngineSession((msg) => {
      messages.push(msg);
    });

    try {
      const logPath = path.join(tempDir, 'session.log');
      await writeFile(
        logPath,
        [
          '2026-01-15T14:00:00.000Z INFO [boot] Service started',
          '2026-01-15T14:00:01.500Z ERROR [api] Handler failed',
          '    at handle (src/api/handler.ts:27:8)',
          '{"timestamp":"2026-01-15T14:00:03.000Z","level":"warn","service":"db","msg":"Slow query","ms":920}',
        ].join('\n') + '\n',
        'utf8',
      );

      await session.handleMessage({
        type: 'openFile',
        requestId: 'open-1',
        filePath: logPath,
        bucketCount: 10,
      });

      const indexed = messages.find((m) => m.type === 'fileIndexed');
      expect(indexed?.type).toBe('fileIndexed');
      if (indexed?.type === 'fileIndexed') {
        expect(indexed.totalMatched).toBe(3);
        expect(indexed.stats.totalLines).toBe(4);
        expect(indexed.levelCounts.error).toBe(1);
        expect(indexed.histogram).toHaveLength(10);
      }

      await session.handleMessage({
        type: 'fetchRows',
        requestId: 'rows-1',
        startIndex: 0,
        count: 10,
      });
      const rowsMsg = messages.find((m) => m.type === 'rowsResult');
      expect(rowsMsg?.type).toBe('rowsResult');
      if (rowsMsg?.type === 'rowsResult') {
        expect(rowsMsg.rows).toHaveLength(3);
        expect(rowsMsg.rows[1]?.deltaMs).toBe(1500);
        expect(rowsMsg.rows[2]?.deltaMs).toBe(1500);
      }

      await session.handleMessage({
        type: 'fetchRowDetail',
        requestId: 'detail-1',
        entryIndex: 1,
      });
      const detailMsg = messages.find((m) => m.type === 'rowDetailResult');
      expect(detailMsg?.type).toBe('rowDetailResult');
      if (detailMsg?.type === 'rowDetailResult') {
        expect(detailMsg.detail.sourceLinks).toEqual([
          {
            filePath: 'src/api/handler.ts',
            line: 27,
            column: 8,
            rawMatch: 'src/api/handler.ts:27:8',
          },
        ]);
      }

      // Invalid regex reports regexError without killing the session
      await session.handleMessage({
        type: 'applyFilter',
        requestId: 'filter-bad',
        query: { search: { text: '(invalid', isRegex: true, caseSensitive: false } },
      });
      const badFilter = messages.find(
        (m) => m.type === 'filterResult' && m.requestId === 'filter-bad',
      );
      expect(badFilter?.type).toBe('filterResult');
      if (badFilter?.type === 'filterResult') {
        expect(badFilter.totalMatched).toBe(0);
        expect(badFilter.regexError).toBeDefined();
      }

      // Subsequent valid filter works cleanly
      await session.handleMessage({
        type: 'applyFilter',
        requestId: 'filter-ok',
        query: { fieldFilters: [{ key: 'service', value: 'db' }] },
      });
      const okFilter = messages.find(
        (m) => m.type === 'filterResult' && m.requestId === 'filter-ok',
      );
      expect(okFilter?.type).toBe('filterResult');
      if (okFilter?.type === 'filterResult') {
        expect(okFilter.totalMatched).toBe(1);
        expect(okFilter.regexError).toBeUndefined();
      }

      // Live settings update recomputes histogram buckets immediately without disturbing filters
      await session.handleMessage({
        type: 'applyFilter',
        requestId: 'filter-reset',
        query: {},
      });
      await session.handleMessage({
        type: 'updateSettings',
        settings: {
          histogramBucketCount: 25,
          slowDeltaThresholdMs: 500,
          tailPollIntervalMs: 400,
        },
      });
      const histogramUpdate = messages.find((m) => m.type === 'histogramUpdated');
      expect(histogramUpdate?.type).toBe('histogramUpdated');
      if (histogramUpdate?.type === 'histogramUpdated') {
        expect(histogramUpdate.histogram).toHaveLength(25);
      }
    } finally {
      session.dispose();
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('emits fileUpdated in tail mode when lines are appended or file is truncated', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'logprism-tail-session-'));
    const updates: Array<Extract<WorkerToHostMessage, { readonly type: 'fileUpdated' }>> = [];
    let nextUpdateResolver:
      ((msg: Extract<WorkerToHostMessage, { readonly type: 'fileUpdated' }>) => void) | undefined;

    const session = new LogEngineSession(
      (msg) => {
        if (msg.type === 'fileUpdated') {
          updates.push(msg);
          if (nextUpdateResolver !== undefined) {
            const resolve = nextUpdateResolver;
            nextUpdateResolver = undefined;
            resolve(msg);
          }
        }
      },
      { tailDebounceMs: 30, tailPollIntervalMs: 80 },
    );

    const awaitNextUpdate = (): Promise<
      Extract<WorkerToHostMessage, { readonly type: 'fileUpdated' }>
    > =>
      new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          nextUpdateResolver = undefined;
          reject(new Error('Timed out waiting for fileUpdated event'));
        }, 3000);
        nextUpdateResolver = (msg) => {
          clearTimeout(timeout);
          resolve(msg);
        };
      });

    try {
      const logPath = path.join(tempDir, 'tailed.log');
      await writeFile(logPath, '2026-01-15T15:00:00.000Z INFO [srv] Initial entry\n', 'utf8');

      await session.handleMessage({ type: 'openFile', requestId: 'open-1', filePath: logPath });
      await session.handleMessage({ type: 'setTailMode', requestId: 'tail-on', enabled: true });

      const appendPromise = awaitNextUpdate();
      await appendFile(
        logPath,
        '2026-01-15T15:00:01.000Z ERROR [srv] Newly appended error\n',
        'utf8',
      );
      const appendUpdate = await appendPromise;
      expect(appendUpdate.reindexed).toBe(false);
      expect(appendUpdate.appendedEntries).toBe(1);
      expect(appendUpdate.totalMatched).toBe(2);
      expect(appendUpdate.levelCounts.error).toBe(1);

      const truncatePromise = awaitNextUpdate();
      await writeFile(logPath, '2026-01-15T15:05:00.000Z WARN [srv] Truncated\n', 'utf8');
      const truncateUpdate = await truncatePromise;
      expect(truncateUpdate.reindexed).toBe(true);
      expect(truncateUpdate.totalMatched).toBe(1);
      expect(truncateUpdate.levelCounts.warn).toBe(1);

      await session.handleMessage({ type: 'setTailMode', requestId: 'tail-off', enabled: false });
      expect(updates.length).toBeGreaterThanOrEqual(2);
    } finally {
      session.dispose();
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});
