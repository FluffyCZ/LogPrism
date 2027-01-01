import { parentPort } from 'node:worker_threads';
import { isHostToWorkerMessage, type WorkerToHostMessage } from '../shared/protocol';
import { LogEngineSession } from './session';

function postMessageToHost(message: WorkerToHostMessage): void {
  parentPort?.postMessage(message);
}

if (parentPort !== null) {
  const session = new LogEngineSession(postMessageToHost);

  parentPort.on('message', (rawMessage: unknown) => {
    if (!isHostToWorkerMessage(rawMessage)) {
      return;
    }
    if (rawMessage.type === 'dispose') {
      session.dispose();
      parentPort?.close();
      return;
    }
    void session.handleMessage(rawMessage);
  });
}
