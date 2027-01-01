import { watch, type FSWatcher } from 'node:fs';
import type { HostToWorkerMessage, WorkerToHostMessage } from '../shared/protocol';
import {
  DEFAULT_HISTOGRAM_BUCKETS,
  DEFAULT_TAIL_POLL_INTERVAL_MS,
  normalizeLogPrismSettings,
  type FilterQuery,
  type LogPrismSettings,
} from '../shared/types';
import { computeHistogram } from './histogram';
import { DEFAULT_INDEX_CHUNK_SIZE, LogIndexer } from './indexer';
import { executeFilter, hydrateMatchedWindow } from './query';

export const DEFAULT_TAIL_DEBOUNCE_MS = 150;
export { DEFAULT_TAIL_POLL_INTERVAL_MS };

export interface LogEngineSessionOptions {
  readonly chunkSize?: number;
  readonly tailDebounceMs?: number;
  readonly tailPollIntervalMs?: number;
}

function extractErrorDetails(error: unknown): { readonly message: string; readonly code?: string } {
  if (error instanceof Error) {
    const codeValue = 'code' in error && typeof error.code === 'string' ? error.code : undefined;
    return codeValue !== undefined
      ? { message: error.message, code: codeValue }
      : { message: error.message };
  }
  return { message: String(error) };
}

/**
 * Stateful log engine session handling typed RPC messages and optional live file tailing.
 * Pure Node.js with zero VS Code or DOM dependencies; used both inside worker_threads
 * and directly in Vitest suites.
 */
export class LogEngineSession {
  private readonly emit: (message: WorkerToHostMessage) => void;
  private readonly chunkSize: number;
  private readonly tailDebounceMs: number;
  private tailPollIntervalMs: number;

  private indexer: LogIndexer | null = null;
  private currentQuery: FilterQuery = {};
  private currentBucketCount: number = DEFAULT_HISTOGRAM_BUCKETS;
  private matchedIndices: Uint32Array = new Uint32Array(0);

  private tailEnabled = false;
  private watcher: FSWatcher | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private tailCheckInFlight = false;
  private tailCheckPending = false;
  private disposed = false;

  private operationQueue: Promise<void> = Promise.resolve();

  constructor(emit: (message: WorkerToHostMessage) => void, options: LogEngineSessionOptions = {}) {
    this.emit = emit;
    this.chunkSize = options.chunkSize ?? DEFAULT_INDEX_CHUNK_SIZE;
    this.tailDebounceMs = options.tailDebounceMs ?? DEFAULT_TAIL_DEBOUNCE_MS;
    this.tailPollIntervalMs = options.tailPollIntervalMs ?? DEFAULT_TAIL_POLL_INTERVAL_MS;
  }

  public handleMessage(message: HostToWorkerMessage): Promise<void> {
    if (this.disposed) {
      return Promise.resolve();
    }
    if (message.type === 'dispose') {
      this.dispose();
      return Promise.resolve();
    }

    const next = this.operationQueue.then(async () => {
      if (this.disposed) {
        return;
      }
      await this.processMessage(message);
    });

    // Keep queue alive even if an unexpected error escapes.
    this.operationQueue = next.catch(() => {});
    return next;
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.tailEnabled = false;
    this.stopWatching();
    this.indexer = null;
    this.matchedIndices = new Uint32Array(0);
  }

  private post(message: WorkerToHostMessage): void {
    if (!this.disposed) {
      this.emit(message);
    }
  }

  private postError(message: string, requestId?: string, code?: string): void {
    this.post({
      type: 'error',
      ...(requestId !== undefined ? { requestId } : {}),
      message,
      ...(code !== undefined ? { code } : {}),
    });
  }

  private async processMessage(
    message: Exclude<HostToWorkerMessage, { readonly type: 'dispose' }>,
  ): Promise<void> {
    switch (message.type) {
      case 'openFile':
        await this.handleOpenFile(message.requestId, message.filePath, message.bucketCount);
        return;
      case 'applyFilter':
        await this.handleApplyFilter(message.requestId, message.query, message.bucketCount);
        return;
      case 'fetchRows':
        await this.handleFetchRows(message.requestId, message.startIndex, message.count);
        return;
      case 'fetchRowDetail':
        await this.handleFetchRowDetail(message.requestId, message.entryIndex);
        return;
      case 'setTailMode':
        this.handleSetTailMode(message.requestId, message.enabled);
        return;
      case 'updateSettings':
        this.handleUpdateSettings(message.settings);
        return;
    }
  }

  private async handleOpenFile(
    requestId: string,
    filePath: string,
    bucketCount?: number,
  ): Promise<void> {
    this.stopWatching();
    this.currentQuery = {};
    if (bucketCount !== undefined && bucketCount >= 1) {
      this.currentBucketCount = Math.floor(bucketCount);
    }

    try {
      const nextIndexer = new LogIndexer(filePath, { chunkSize: this.chunkSize });
      const stats = await nextIndexer.index();
      if (this.disposed) {
        return;
      }

      this.indexer = nextIndexer;
      const entryCount = nextIndexer.getEntryCount();
      const allIndices = new Uint32Array(entryCount);
      for (let i = 0; i < entryCount; i += 1) {
        allIndices[i] = i;
      }
      this.matchedIndices = allIndices;

      const levelCounts = nextIndexer.getLevelCounts();
      const histogram = computeHistogram(nextIndexer, allIndices, this.currentBucketCount);

      this.post({
        type: 'fileIndexed',
        requestId,
        stats,
        levelCounts,
        histogram,
        totalMatched: entryCount,
      });

      if (this.tailEnabled) {
        this.startWatching();
      }
    } catch (error: unknown) {
      this.indexer = null;
      this.matchedIndices = new Uint32Array(0);
      const details = extractErrorDetails(error);
      this.postError(details.message, requestId, details.code);
    }
  }

  private async handleApplyFilter(
    requestId: string,
    query: FilterQuery,
    bucketCount?: number,
  ): Promise<void> {
    if (this.indexer === null) {
      this.postError(
        'No file is currently open in the LogPrism engine.',
        requestId,
        'NO_ACTIVE_FILE',
      );
      return;
    }

    if (bucketCount !== undefined && bucketCount >= 1) {
      this.currentBucketCount = Math.floor(bucketCount);
    }
    this.currentQuery = query;

    try {
      const result = await executeFilter(this.indexer, query);
      if (this.disposed) {
        return;
      }
      this.matchedIndices = result.matchedIndices;
      const histogram = computeHistogram(
        this.indexer,
        result.matchedIndices,
        this.currentBucketCount,
      );

      this.post({
        type: 'filterResult',
        requestId,
        totalMatched: result.matchedIndices.length,
        levelCounts: result.levelCounts,
        histogram,
        ...(result.regexError !== undefined ? { regexError: result.regexError } : {}),
      });
    } catch (error: unknown) {
      const details = extractErrorDetails(error);
      this.postError(details.message, requestId, details.code);
    }
  }

  private async handleFetchRows(
    requestId: string,
    startIndex: number,
    count: number,
  ): Promise<void> {
    if (this.indexer === null) {
      this.postError(
        'No file is currently open in the LogPrism engine.',
        requestId,
        'NO_ACTIVE_FILE',
      );
      return;
    }

    try {
      const safeStart = Math.max(0, Math.floor(startIndex));
      const rows = await hydrateMatchedWindow(this.indexer, this.matchedIndices, safeStart, count);
      if (this.disposed) {
        return;
      }
      this.post({
        type: 'rowsResult',
        requestId,
        startIndex: safeStart,
        rows,
      });
    } catch (error: unknown) {
      const details = extractErrorDetails(error);
      this.postError(details.message, requestId, details.code);
    }
  }

  private async handleFetchRowDetail(requestId: string, entryIndex: number): Promise<void> {
    if (this.indexer === null) {
      this.postError(
        'No file is currently open in the LogPrism engine.',
        requestId,
        'NO_ACTIVE_FILE',
      );
      return;
    }

    try {
      const detail = await this.indexer.readEntryDetail(entryIndex);
      if (this.disposed) {
        return;
      }
      if (detail === null) {
        this.postError(
          `Entry index ${entryIndex} is out of bounds.`,
          requestId,
          'INVALID_ENTRY_INDEX',
        );
        return;
      }
      this.post({
        type: 'rowDetailResult',
        requestId,
        detail,
      });
    } catch (error: unknown) {
      const details = extractErrorDetails(error);
      this.postError(details.message, requestId, details.code);
    }
  }

  private handleSetTailMode(requestId: string, enabled: boolean): void {
    this.tailEnabled = enabled;
    if (enabled && this.indexer !== null) {
      this.startWatching();
    } else {
      this.stopWatching();
    }
    this.post({
      type: 'tailModeChanged',
      requestId,
      enabled: this.tailEnabled,
    });
  }

  private handleUpdateSettings(rawSettings: LogPrismSettings): void {
    const normalized = normalizeLogPrismSettings(rawSettings);
    const bucketCountChanged = normalized.histogramBucketCount !== this.currentBucketCount;
    const pollIntervalChanged = normalized.tailPollIntervalMs !== this.tailPollIntervalMs;

    this.currentBucketCount = normalized.histogramBucketCount;
    this.tailPollIntervalMs = normalized.tailPollIntervalMs;

    if (pollIntervalChanged && this.tailEnabled && this.indexer !== null) {
      this.restartPollTimer();
    }

    if (bucketCountChanged && this.indexer !== null) {
      const histogram = computeHistogram(
        this.indexer,
        this.matchedIndices,
        this.currentBucketCount,
      );
      this.post({
        type: 'histogramUpdated',
        histogram,
      });
    }
  }

  private restartPollTimer(): void {
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.disposed || !this.tailEnabled || this.indexer === null) {
      return;
    }
    this.pollTimer = setInterval(() => {
      this.scheduleTailCheck();
    }, this.tailPollIntervalMs);
    this.pollTimer.unref();
  }

  private startWatching(): void {
    this.stopWatching();
    if (this.disposed || !this.tailEnabled || this.indexer === null) {
      return;
    }

    const filePath = this.indexer.filePath;
    try {
      const fsWatcher = watch(filePath, { persistent: false }, () => {
        this.scheduleTailCheck();
      });
      fsWatcher.on('error', () => {
        // Ignore transient watcher errors (e.g. file rotation); poll fallback handles recovery.
      });
      this.watcher = fsWatcher;
    } catch {
      // Fall back to polling if fs.watch is unavailable on this filesystem.
    }

    this.restartPollTimer();
  }

  private stopWatching(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.watcher !== null) {
      try {
        this.watcher.close();
      } catch {
        // Ignore close errors.
      }
      this.watcher = null;
    }
    this.tailCheckPending = false;
  }

  private scheduleTailCheck(): void {
    if (this.disposed || !this.tailEnabled || this.indexer === null) {
      return;
    }
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      this.enqueueTailRefresh();
    }, this.tailDebounceMs);
    this.debounceTimer.unref();
  }

  private enqueueTailRefresh(): void {
    if (this.disposed || !this.tailEnabled || this.indexer === null) {
      return;
    }
    if (this.tailCheckInFlight) {
      this.tailCheckPending = true;
      return;
    }

    this.tailCheckInFlight = true;
    const run = this.operationQueue.then(async () => {
      try {
        await this.performTailRefresh();
      } finally {
        this.tailCheckInFlight = false;
        if (this.tailCheckPending && !this.disposed && this.tailEnabled) {
          this.tailCheckPending = false;
          this.scheduleTailCheck();
        }
      }
    });
    this.operationQueue = run.catch(() => {});
  }

  private async performTailRefresh(): Promise<void> {
    if (this.disposed || !this.tailEnabled || this.indexer === null) {
      return;
    }

    let appendResult;
    try {
      appendResult = await this.indexer.appendFromOffset();
    } catch {
      // Transient stat/read error during external file rotation; retry on next watch/poll tick.
      return;
    }

    if (this.disposed || !appendResult.changed) {
      return;
    }

    if (appendResult.reindexed && this.tailEnabled) {
      // Re-attach watcher in case the file was replaced via rename.
      this.startWatching();
    }

    const filterResult = await executeFilter(this.indexer, this.currentQuery);
    if (this.disposed) {
      return;
    }

    this.matchedIndices = filterResult.matchedIndices;
    const histogram = computeHistogram(
      this.indexer,
      filterResult.matchedIndices,
      this.currentBucketCount,
    );

    this.post({
      type: 'fileUpdated',
      stats: appendResult.stats,
      levelCounts: this.indexer.getLevelCounts(),
      filteredLevelCounts: filterResult.levelCounts,
      histogram,
      totalMatched: filterResult.matchedIndices.length,
      appendedEntries: appendResult.appendedEntries,
      reindexed: appendResult.reindexed,
    });
  }
}
