import * as vscode from 'vscode';
import { LogPrismEditorProvider, openUriAsRawText } from './provider';

function resolveUriFromActiveTab(): vscode.Uri | undefined {
  const activeTab = vscode.window.tabGroups.activeTabGroup.activeTab;
  if (activeTab === undefined) {
    return undefined;
  }
  const input = activeTab.input;
  if (input instanceof vscode.TabInputText || input instanceof vscode.TabInputCustom) {
    return input.uri;
  }
  return undefined;
}

export function activate(context: vscode.ExtensionContext): void {
  const provider = new LogPrismEditorProvider(context.extensionUri);

  const editorRegistration = vscode.window.registerCustomEditorProvider(
    LogPrismEditorProvider.viewType,
    provider,
    {
      webviewOptions: {
        retainContextWhenHidden: true,
      },
      supportsMultipleEditorsPerDocument: false,
    },
  );

  const openWithLogPrismCommand = vscode.commands.registerCommand(
    'logprism.openWithLogPrism',
    async (resourceUri?: vscode.Uri) => {
      const targetUri =
        resourceUri ?? vscode.window.activeTextEditor?.document.uri ?? resolveUriFromActiveTab();

      if (targetUri === undefined) {
        void vscode.window.showWarningMessage(
          'LogPrism: Select or open a log file first to inspect it with LogPrism.',
        );
        return;
      }

      await vscode.commands.executeCommand(
        'vscode.openWith',
        targetUri,
        LogPrismEditorProvider.viewType,
      );
    },
  );

  const openRawTextCommand = vscode.commands.registerCommand(
    'logprism.openRawText',
    async (resourceUri?: vscode.Uri) => {
      const targetUri = resourceUri ?? provider.getActiveDocumentUri() ?? resolveUriFromActiveTab();

      if (targetUri === undefined) {
        void vscode.window.showWarningMessage(
          'LogPrism: No active log file found to open as raw text.',
        );
        return;
      }

      await openUriAsRawText(targetUri);
    },
  );

  context.subscriptions.push(editorRegistration, openWithLogPrismCommand, openRawTextCommand);
}

export function deactivate(): void {
  // All resources are cleaned up via context.subscriptions and webview panel disposal.
}
