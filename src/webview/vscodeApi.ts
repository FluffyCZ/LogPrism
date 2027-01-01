import type { WebviewToHostMessage } from '../shared/protocol';

const vscodeApi = typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : undefined;

export function postToHost(message: WebviewToHostMessage): void {
  vscodeApi?.postMessage(message);
}
