import { parentPort, workerData } from 'node:worker_threads';
import { LumenError } from '../errors';
import type { Launch } from './entries';
import { desktopSystem } from './install';
import { type DesktopAction, desktopOperation } from './runtime';

if (parentPort) {
  const { spec, action } = workerData as { spec: Launch; action: DesktopAction };
  try {
    parentPort.postMessage({ state: desktopOperation(desktopSystem(spec), spec, action) });
  } catch (error) {
    parentPort.postMessage({ error: error instanceof LumenError ? error.code : 'desktop_failed' });
  }
}
