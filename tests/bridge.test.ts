import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { EngineWorkerBridge } from '../src/extension/bridge';
import type { WorkerToHostMessage } from '../src/shared/protocol';

describe('EngineWorkerBridge', () => {
  it('immediately reports a fatal error when the worker bundle path does not exist', () => {
    const fatalErrors: string[] = [];
    const bridge = new EngineWorkerBridge(path.join(os.tmpdir(), 'nonexistent-worker.js'), {
      onMessage: () => {},
      onFatalError: (message) => {
        fatalErrors.push(message);
      },
    });

    expect(bridge.isAlive()).toBe(false);
    expect(fatalErrors).toHaveLength(1);
    expect(fatalErrors[0]).toContain('worker bundle not found');
    bridge.dispose();
  });

  it('forwards runtime worker errors and non-zero exits instead of hanging silently', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'logprism-bridge-test-'));
    try {
      const crashingWorkerPath = path.join(tempDir, 'crash-worker.cjs');
      await writeFile(crashingWorkerPath, 'throw new Error("simulated worker crash");\n', 'utf8');

      const fatalError = await new Promise<string>((resolve) => {
        const bridge = new EngineWorkerBridge(crashingWorkerPath, {
          onMessage: () => {},
          onFatalError: (message) => {
            bridge.dispose();
            resolve(message);
          },
        });
      });

      expect(fatalError).toContain('simulated worker crash');

      const exitingWorkerPath = path.join(tempDir, 'exit-worker.cjs');
      await writeFile(exitingWorkerPath, 'process.exit(2);\n', 'utf8');

      const exitError = await new Promise<string>((resolve) => {
        const bridge = new EngineWorkerBridge(exitingWorkerPath, {
          onMessage: () => {},
          onFatalError: (message) => {
            bridge.dispose();
            resolve(message);
          },
        });
      });

      expect(exitError).toContain('exit code 2');
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('spawns worker with empty execArgv and round-trips typed messages cleanly', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'logprism-bridge-ok-'));
    try {
      const okWorkerPath = path.join(tempDir, 'ok-worker.cjs');
      await writeFile(
        okWorkerPath,
        [
          "const { parentPort } = require('node:worker_threads');",
          "parentPort.on('message', (msg) => {",
          "  if (msg.type === 'openFile') {",
          '    parentPort.postMessage({',
          "      type: 'fileIndexed',",
          '      requestId: msg.requestId,',
          '      stats: {',
          '        filePath: msg.filePath,',
          '        fileName: JSON.stringify(process.execArgv),',
          '        fileSizeBytes: 12,',
          '        totalLines: 1,',
          '        totalEntries: 1,',
          '        indexedBytes: 12,',
          '        loadTimeMs: 0.5,',
          '        minTimestampMs: null,',
          '        maxTimestampMs: null,',
          '      },',
          '      levelCounts: { trace: 0, debug: 0, info: 1, warn: 0, error: 0, fatal: 0, unknown: 0 },',
          '      histogram: [],',
          '      totalMatched: 1,',
          '    });',
          "  } else if (msg.type === 'dispose') {",
          '    parentPort.close();',
          '  }',
          '});',
        ].join('\n'),
        'utf8',
      );

      const response = await new Promise<WorkerToHostMessage>((resolve, reject) => {
        const bridge = new EngineWorkerBridge(okWorkerPath, {
          onMessage: (message) => {
            bridge.dispose();
            resolve(message);
          },
          onFatalError: (message) => {
            bridge.dispose();
            reject(new Error(message));
          },
        });
        bridge.openFile('req-1', 'C:\\logs\\sample.log');
      });

      expect(response.type).toBe('fileIndexed');
      if (response.type === 'fileIndexed') {
        expect(response.requestId).toBe('req-1');
        expect(response.stats.fileName).toBe('[]');
      }
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});
