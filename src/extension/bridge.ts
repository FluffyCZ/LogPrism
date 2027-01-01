import { existsSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import type * as vscode from 'vscode';
import {
  isWorkerToHostMessage,
  type HostToWorkerMessage,
  type WorkerToHostMessage,
} from '../shared/protocol';
import type { FilterQuery, LogPrismSettings } from '../shared/types';

export interface EngineWorkerCallbacks {
  readonly onMessage: (message: WorkerToHostMessage) => void;
  readonly onFatalError: (message: string) => void;
}

/**
 * Manages a dedicated Node.js worker_threads instance for one LogPrism editor tab
 * and enforces strictly typed message passing across the worker boundary.
 */
export class EngineWorkerBridge implements vscode.Disposable {
  private readonly callbacks: EngineWorkerCallbacks;
  private readonly worker: Worker | undefined;
  private disposed = false;
  private terminated = false;
  private fatalError: string | undefined;

  constructor(workerScriptPath: string, callbacks: EngineWorkerCallbacks) {
    this.callbacks = callbacks;

    if (!existsSync(workerScriptPath)) {
      this.terminated = true;
      this.reportFatalError(
        `LogPrism worker bundle not found at "${workerScriptPath}". Run "pnpm build" and reload.`,
      );
      return;
    }

    let createdWorker: Worker;
    try {
      // Clear execArgv so the worker never inherits VS Code Extension Host debug flags
      // (such as --inspect-brk=... or --nolazy) when running under F5.
      createdWorker = new Worker(workerScriptPath, { execArgv: [] });
    } catch (error: unknown) {
      this.terminated = true;
      const reason = error instanceof Error ? error.message : String(error);
      this.reportFatalError(`Failed to start LogPrism worker: ${reason}`);
      return;
    }

    this.worker = createdWorker;

    this.worker.on('message', (rawMessage: unknown) => {
      if (this.disposed) {
        return;
      }
      if (!isWorkerToHostMessage(rawMessage)) {
        this.reportFatalError('Received malformed message from LogPrism worker.');
        return;
      }
      this.callbacks.onMessage(rawMessage);
    });

    this.worker.on('messageerror', (error: Error) => {
      if (this.disposed) {
        return;
      }
      this.reportFatalError(`Failed to deserialize message from LogPrism worker: ${error.message}`);
    });

    this.worker.on('error', (error: Error) => {
      if (this.disposed) {
        return;
      }
      this.terminated = true;
      this.reportFatalError(`LogPrism worker error: ${error.message}`);
    });

    this.worker.on('exit', (exitCode: number) => {
      this.terminated = true;
      if (this.disposed || this.fatalError !== undefined) {
        return;
      }
      const message =
        exitCode === 0
          ? 'LogPrism worker exited unexpectedly.'
          : `LogPrism worker stopped unexpectedly (exit code ${exitCode}).`;
      this.reportFatalError(message);
    });
  }

  public isAlive(): boolean {
    return (
      !this.disposed &&
      !this.terminated &&
      this.worker !== undefined &&
      this.fatalError === undefined
    );
  }

  public openFile(requestId: string, filePath: string, bucketCount?: number): void {
    const payload: HostToWorkerMessage =
      bucketCount !== undefined
        ? { type: 'openFile', requestId, filePath, bucketCount }
        : { type: 'openFile', requestId, filePath };
    this.postMessage(payload);
  }

  public applyFilter(requestId: string, query: FilterQuery, bucketCount?: number): void {
    const payload: HostToWorkerMessage =
      bucketCount !== undefined
        ? { type: 'applyFilter', requestId, query, bucketCount }
        : { type: 'applyFilter', requestId, query };
    this.postMessage(payload);
  }

  public fetchRows(requestId: string, startIndex: number, count: number): void {
    this.postMessage({ type: 'fetchRows', requestId, startIndex, count });
  }

  public fetchRowDetail(requestId: string, entryIndex: number): void {
    this.postMessage({ type: 'fetchRowDetail', requestId, entryIndex });
  }

  public setTailMode(requestId: string, enabled: boolean): void {
    this.postMessage({ type: 'setTailMode', requestId, enabled });
  }

  public updateSettings(settings: LogPrismSettings): void {
    this.postMessage({ type: 'updateSettings', settings });
  }

  public postMessage(message: HostToWorkerMessage): void {
    if (this.disposed) {
      return;
    }
    if (!this.isAlive() || this.worker === undefined) {
      this.callbacks.onFatalError(this.fatalError ?? 'LogPrism worker is no longer running.');
      return;
    }
    try {
      this.worker.postMessage(message);
    } catch (error: unknown) {
      this.terminated = true;
      const reason = error instanceof Error ? error.message : String(error);
      this.reportFatalError(`Failed to communicate with LogPrism worker: ${reason}`);
    }
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.terminated = true;
    if (this.worker === undefined) {
      return;
    }
    try {
      this.worker.postMessage({ type: 'dispose' } satisfies HostToWorkerMessage);
    } catch {
      // Worker may already be terminating.
    }
    this.worker.removeAllListeners();
    void this.worker.terminate();
  }

  private reportFatalError(message: string): void {
    if (this.disposed) {
      return;
    }
    if (this.fatalError === undefined) {
      this.fatalError = message;
    }
    this.callbacks.onFatalError(message);
  }
}
