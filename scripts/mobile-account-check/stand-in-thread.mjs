/**
 * Runs the stand-in server in its own thread. The Android driver waits for adb
 * without letting anything else run, so a server beside it could not answer.
 */
import {
  isMainThread,
  parentPort,
  Worker,
  workerData,
} from 'node:worker_threads';
import { startStandIn } from './stand-in.mjs';

export async function startStandInThread(options) {
  const thread = new Worker(new URL(import.meta.url), {
    workerData: { standIn: options },
  });
  const next = () =>
    new Promise((resolve, reject) => {
      thread.once('message', resolve);
      thread.once('error', reject);
    });
  const { port } = await next();
  return {
    log: [],
    port,
    async stop() {
      const answer = next();
      thread.postMessage('stop');
      this.log = await answer;
      await thread.terminate();
    },
  };
}

if (!isMainThread && workerData?.standIn) {
  const server = await startStandIn(workerData.standIn);
  parentPort.once('message', async () => {
    await server.stop();
    parentPort.postMessage(server.log);
  });
  parentPort.postMessage({ port: server.port });
}
