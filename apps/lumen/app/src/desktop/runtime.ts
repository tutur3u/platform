import { Worker } from 'node:worker_threads';
import { LumenError } from '../errors';
import type { Launch } from './entries';
import { desktopStatus, type DesktopState, launchSpec, manageDesktop, skipAutoInstall, type System } from './install';

export type DesktopAction = 'status' | 'install';
export type DesktopRunner = (action: DesktopAction) => DesktopState | Promise<DesktopState>;

export function desktopOperation(system: System, spec: Launch, action: DesktopAction) {
  if (action === 'install') manageDesktop(system, spec, 'repair');
  return desktopStatus(system, spec);
}

// Hashing a bundle and waiting for native tools must not block the loopback
// server. Only the parent process supplies the launch configuration.
function background(spec: Launch, action: DesktopAction) {
  return new Promise<DesktopState>((resolve, reject) => {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { workerData: { spec, action } });
    worker.once('message', (result: { state: DesktopState } | { error: string }) => {
      if ('state' in result) resolve(result.state);
      else reject(new LumenError(result.error));
    });
    worker.once('error', reject);
    worker.once('exit', () => reject(new LumenError('desktop_failed', 500)));
  });
}

export function desktopRuntime(home: string, port: number): DesktopRunner {
  const spec = launchSpec(home, port);
  if (!['darwin', 'linux', 'win32'].includes(process.platform)) return () => 'unsupported';
  if (skipAutoInstall(process.env, process.platform)) return () => 'disabled';
  return action => background(spec, action);
}
