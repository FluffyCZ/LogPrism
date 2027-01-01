import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import {
  isWebviewToHostMessage,
  type HostToWebviewMessage,
  type WebviewToHostMessage,
  type WorkerToHostMessage,
} from '../shared/protocol';
import { EngineWorkerBridge } from './bridge';

export class LogPrismDocument implements vscode.CustomDocument {
  public readonly uri: vscode.Uri;

  constructor(uri: vscode.Uri) {
    this.uri = uri;
  }

  public dispose(): void {
    // Readonly document has no mutable resources of its own.
  }
}

export async function openUriAsRawText(uri: vscode.Uri): Promise<void> {
  await vscode.commands.executeCommand('vscode.openWith', uri, 'default');
}

function createNonce(): string {
  return randomBytes(24).toString('base64');
}

function resolveWorkerScriptPath(extensionUri: vscode.Uri): string {
  if (typeof __dirname === 'string') {
    const adjacentWorkerPath = path.join(__dirname, 'worker.js');
    if (existsSync(adjacentWorkerPath)) {
      return adjacentWorkerPath;
    }
  }
  return vscode.Uri.joinPath(extensionUri, 'dist', 'worker.js').fsPath;
}

export class LogPrismEditorProvider implements vscode.CustomReadonlyEditorProvider<LogPrismDocument> {
  public static readonly viewType = 'logprism.logEditor';

  private readonly extensionUri: vscode.Uri;
  private activeDocumentUri: vscode.Uri | undefined;

  constructor(extensionUri: vscode.Uri) {
    this.extensionUri = extensionUri;
  }

  public getActiveDocumentUri(): vscode.Uri | undefined {
    return this.activeDocumentUri;
  }

  public openCustomDocument(
    uri: vscode.Uri,
    _openContext: vscode.CustomDocumentOpenContext,
    _token: vscode.CancellationToken,
  ): LogPrismDocument {
    return new LogPrismDocument(uri);
  }

  public resolveCustomEditor(
    document: LogPrismDocument,
    webviewPanel: vscode.WebviewPanel,
    _token: vscode.CancellationToken,
  ): void {
    const webviewDistUri = vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview');
    const workerScriptPath = resolveWorkerScriptPath(this.extensionUri);

    webviewPanel.webview.options = {
      enableScripts: true,
      localResourceRoots: [webviewDistUri],
    };

    if (webviewPanel.active) {
      this.activeDocumentUri = document.uri;
    }

    let bridge: EngineWorkerBridge | undefined;
    let latestOpenId: string | undefined;
    let latestFilterId: string | undefined;
    let latestRowsId: string | undefined;
    let latestDetailId: string | undefined;
    let latestTailId: string | undefined;
    let disposed = false;

    const postToWebview = (message: HostToWebviewMessage): void => {
      if (disposed) {
        return;
      }
      void webviewPanel.webview.postMessage(message);
    };

    const isKnownActiveRequest = (requestId: string | undefined): boolean => {
      if (requestId === undefined) {
        return true;
      }
      return (
        requestId === latestOpenId ||
        requestId === latestFilterId ||
        requestId === latestRowsId ||
        requestId === latestDetailId ||
        requestId === latestTailId
      );
    };

    const ensureBridge = (): EngineWorkerBridge => {
      if (bridge !== undefined && bridge.isAlive()) {
        return bridge;
      }
      bridge?.dispose();
      bridge = new EngineWorkerBridge(workerScriptPath, {
        onMessage: (workerMessage: WorkerToHostMessage) => {
          switch (workerMessage.type) {
            case 'fileIndexed':
              if (workerMessage.requestId !== latestOpenId) {
                return;
              }
              postToWebview({
                type: 'fileIndexed',
                stats: workerMessage.stats,
                levelCounts: workerMessage.levelCounts,
                histogram: workerMessage.histogram,
                totalMatched: workerMessage.totalMatched,
              });
              return;
            case 'filterResult':
              if (workerMessage.requestId !== latestFilterId) {
                return;
              }
              postToWebview({
                type: 'filterResult',
                totalMatched: workerMessage.totalMatched,
                levelCounts: workerMessage.levelCounts,
                histogram: workerMessage.histogram,
                ...(workerMessage.regexError !== undefined
                  ? { regexError: workerMessage.regexError }
                  : {}),
              });
              return;
            case 'rowsResult':
              if (workerMessage.requestId !== latestRowsId) {
                return;
              }
              postToWebview({
                type: 'rowsResult',
                startIndex: workerMessage.startIndex,
                rows: workerMessage.rows,
              });
              return;
            case 'rowDetailResult':
              if (workerMessage.requestId !== latestDetailId) {
                return;
              }
              postToWebview({
                type: 'rowDetailResult',
                detail: workerMessage.detail,
              });
              return;
            case 'tailModeChanged':
              if (workerMessage.requestId !== latestTailId) {
                return;
              }
              postToWebview({
                type: 'tailModeChanged',
                enabled: workerMessage.enabled,
              });
              return;
            case 'fileUpdated':
              postToWebview({
                type: 'fileUpdated',
                stats: workerMessage.stats,
                levelCounts: workerMessage.levelCounts,
                filteredLevelCounts: workerMessage.filteredLevelCounts,
                histogram: workerMessage.histogram,
                totalMatched: workerMessage.totalMatched,
                appendedEntries: workerMessage.appendedEntries,
                reindexed: workerMessage.reindexed,
              });
              return;
            case 'error':
              if (!isKnownActiveRequest(workerMessage.requestId)) {
                return;
              }
              postToWebview({
                type: 'error',
                message: workerMessage.message,
                ...(workerMessage.code !== undefined ? { code: workerMessage.code } : {}),
              });
              return;
          }
        },
        onFatalError: (errorMessage: string) => {
          postToWebview({
            type: 'error',
            message: errorMessage,
            code: 'WORKER_ERROR',
          });
        },
      });
      return bridge;
    };

    const loadCurrentDocument = (): void => {
      if (document.uri.scheme !== 'file') {
        postToWebview({
          type: 'error',
          message: `LogPrism currently supports local file URIs only (received "${document.uri.scheme}:").`,
          code: 'UNSUPPORTED_URI_SCHEME',
        });
        return;
      }

      const filePath = document.uri.fsPath;
      postToWebview({
        type: 'fileLoading',
        fileName: path.basename(filePath),
        filePath,
      });

      const activeBridge = ensureBridge();
      if (!activeBridge.isAlive()) {
        return;
      }

      const requestId = randomUUID();
      latestOpenId = requestId;
      latestFilterId = undefined;
      latestRowsId = undefined;
      latestDetailId = undefined;
      activeBridge.openFile(requestId, filePath);
    };

    const handleWebviewMessage = (message: WebviewToHostMessage): void => {
      switch (message.type) {
        case 'ready':
        case 'reloadFile':
          loadCurrentDocument();
          return;
        case 'openRawText':
          void openUriAsRawText(document.uri);
          return;
        case 'applyFilter': {
          const activeBridge = ensureBridge();
          if (!activeBridge.isAlive()) {
            return;
          }
          const requestId = randomUUID();
          latestFilterId = requestId;
          activeBridge.applyFilter(requestId, message.query, message.bucketCount);
          return;
        }
        case 'fetchRows': {
          const activeBridge = ensureBridge();
          if (!activeBridge.isAlive()) {
            return;
          }
          const requestId = randomUUID();
          latestRowsId = requestId;
          activeBridge.fetchRows(requestId, message.startIndex, message.count);
          return;
        }
        case 'fetchRowDetail': {
          const activeBridge = ensureBridge();
          if (!activeBridge.isAlive()) {
            return;
          }
          const requestId = randomUUID();
          latestDetailId = requestId;
          activeBridge.fetchRowDetail(requestId, message.entryIndex);
          return;
        }
        case 'setTailMode': {
          const activeBridge = ensureBridge();
          if (!activeBridge.isAlive()) {
            return;
          }
          const requestId = randomUUID();
          latestTailId = requestId;
          activeBridge.setTailMode(requestId, message.enabled);
          return;
        }
      }
    };

    // Register listeners before setting webview HTML to prevent any handshake race condition.
    const disposables: vscode.Disposable[] = [
      webviewPanel.webview.onDidReceiveMessage((rawMessage: unknown) => {
        if (!isWebviewToHostMessage(rawMessage)) {
          return;
        }
        handleWebviewMessage(rawMessage);
      }),
      webviewPanel.onDidChangeViewState((event) => {
        if (event.webviewPanel.active) {
          this.activeDocumentUri = document.uri;
        } else if (this.activeDocumentUri?.toString() === document.uri.toString()) {
          this.activeDocumentUri = undefined;
        }
      }),
    ];

    webviewPanel.onDidDispose(() => {
      disposed = true;
      if (this.activeDocumentUri?.toString() === document.uri.toString()) {
        this.activeDocumentUri = undefined;
      }
      bridge?.dispose();
      bridge = undefined;
      for (const item of disposables) {
        item.dispose();
      }
      disposables.length = 0;
    });

    webviewPanel.webview.html = this.buildWebviewHtml(webviewPanel.webview, webviewDistUri);
  }

  private buildWebviewHtml(webview: vscode.Webview, webviewDistUri: vscode.Uri): string {
    const nonce = createNonce();
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(webviewDistUri, 'webview.js'));
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(webviewDistUri, 'webview.css'));

    const cspDirectives = [
      "default-src 'none'",
      `img-src ${webview.cspSource} data:`,
      `font-src ${webview.cspSource}`,
      `style-src ${webview.cspSource}`,
      `script-src 'nonce-${nonce}'`,
    ].join('; ');

    return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta http-equiv="Content-Security-Policy" content="${cspDirectives}" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>LogPrism</title>
    <link rel="stylesheet" href="${styleUri.toString()}" />
  </head>
  <body>
    <div id="app"></div>
    <script type="module" nonce="${nonce}" src="${scriptUri.toString()}"></script>
  </body>
</html>`;
  }
}
