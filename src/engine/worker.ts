import { parentPort } from 'node:worker_threads';
import {
  isHostToWorkerMessage,
  type HostToWorkerMessage,
  type WorkerToHostMessage,
} from '../shared/protocol';
import { DEFAULT_PREVIEW_LINE_LIMIT, loadFilePreview } from './fileLoader';

function postMessageToHost(message: WorkerToHostMessage): void {
  parentPort?.postMessage(message);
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

async function handleMessage(message: HostToWorkerMessage): Promise<void> {
  switch (message.type) {
    case 'openFile': {
      try {
        const result = await loadFilePreview(
          message.filePath,
          message.previewLineLimit ?? DEFAULT_PREVIEW_LINE_LIMIT,
        );
        postMessageToHost({
          type: 'fileOpened',
          requestId: message.requestId,
          stats: result.stats,
          previewLines: result.previewLines,
          previewTruncated: result.previewTruncated,
        });
      } catch (error: unknown) {
        const details = extractErrorDetails(error);
        postMessageToHost({
          type: 'error',
          requestId: message.requestId,
          message: details.message,
          ...(details.code !== undefined ? { code: details.code } : {}),
        });
      }
      return;
    }
    case 'dispose': {
      parentPort?.close();
      return;
    }
  }
}

if (parentPort !== null) {
  parentPort.on('message', (rawMessage: unknown) => {
    if (!isHostToWorkerMessage(rawMessage)) {
      return;
    }
    void handleMessage(rawMessage);
  });
}
