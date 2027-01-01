import type { FileStats, PreviewLine } from './types';

/**
 * Messages sent from the VS Code Webview UI to the Extension Host.
 */
export type WebviewToHostMessage =
  { readonly type: 'ready' } | { readonly type: 'openRawText' } | { readonly type: 'reloadFile' };

/**
 * Messages sent from the Extension Host to the VS Code Webview UI.
 */
export type HostToWebviewMessage =
  | {
      readonly type: 'fileLoading';
      readonly fileName: string;
      readonly filePath: string;
    }
  | {
      readonly type: 'fileLoaded';
      readonly stats: FileStats;
      readonly previewLines: readonly PreviewLine[];
      readonly previewTruncated: boolean;
    }
  | {
      readonly type: 'error';
      readonly message: string;
      readonly code?: string;
    };

/**
 * Messages sent from the Extension Host to the Node.js Engine Worker.
 */
export type HostToWorkerMessage =
  | {
      readonly type: 'openFile';
      readonly requestId: string;
      readonly filePath: string;
      readonly previewLineLimit?: number;
    }
  | { readonly type: 'dispose' };

/**
 * Messages sent from the Node.js Engine Worker to the Extension Host.
 */
export type WorkerToHostMessage =
  | {
      readonly type: 'fileOpened';
      readonly requestId: string;
      readonly stats: FileStats;
      readonly previewLines: readonly PreviewLine[];
      readonly previewTruncated: boolean;
    }
  | {
      readonly type: 'error';
      readonly requestId: string;
      readonly message: string;
      readonly code?: string;
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isFileStats(value: unknown): value is FileStats {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value['filePath'] === 'string' &&
    typeof value['fileName'] === 'string' &&
    isFiniteNumber(value['fileSizeBytes']) &&
    isFiniteNumber(value['totalLines']) &&
    isFiniteNumber(value['loadTimeMs'])
  );
}

function isPreviewLine(value: unknown): value is PreviewLine {
  if (!isRecord(value)) {
    return false;
  }
  return isFiniteNumber(value['lineNumber']) && typeof value['text'] === 'string';
}

function isPreviewLineArray(value: unknown): value is readonly PreviewLine[] {
  return Array.isArray(value) && value.every(isPreviewLine);
}

export function isWebviewToHostMessage(value: unknown): value is WebviewToHostMessage {
  if (!isRecord(value)) {
    return false;
  }
  const type = value['type'];
  return type === 'ready' || type === 'openRawText' || type === 'reloadFile';
}

export function isHostToWebviewMessage(value: unknown): value is HostToWebviewMessage {
  if (!isRecord(value)) {
    return false;
  }
  const type = value['type'];
  switch (type) {
    case 'fileLoading':
      return typeof value['fileName'] === 'string' && typeof value['filePath'] === 'string';
    case 'fileLoaded':
      return (
        isFileStats(value['stats']) &&
        isPreviewLineArray(value['previewLines']) &&
        typeof value['previewTruncated'] === 'boolean'
      );
    case 'error':
      return (
        typeof value['message'] === 'string' &&
        (value['code'] === undefined || typeof value['code'] === 'string')
      );
    default:
      return false;
  }
}

export function isHostToWorkerMessage(value: unknown): value is HostToWorkerMessage {
  if (!isRecord(value)) {
    return false;
  }
  const type = value['type'];
  switch (type) {
    case 'openFile':
      return (
        typeof value['requestId'] === 'string' &&
        typeof value['filePath'] === 'string' &&
        (value['previewLineLimit'] === undefined || typeof value['previewLineLimit'] === 'number')
      );
    case 'dispose':
      return true;
    default:
      return false;
  }
}

export function isWorkerToHostMessage(value: unknown): value is WorkerToHostMessage {
  if (!isRecord(value)) {
    return false;
  }
  const type = value['type'];
  switch (type) {
    case 'fileOpened':
      return (
        typeof value['requestId'] === 'string' &&
        isFileStats(value['stats']) &&
        isPreviewLineArray(value['previewLines']) &&
        typeof value['previewTruncated'] === 'boolean'
      );
    case 'error':
      return (
        typeof value['requestId'] === 'string' &&
        typeof value['message'] === 'string' &&
        (value['code'] === undefined || typeof value['code'] === 'string')
      );
    default:
      return false;
  }
}
