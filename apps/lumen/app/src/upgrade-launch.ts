import { checkout, cliEntry } from './cli-instance';
import { LumenError } from './errors';

const START_TIMEOUT = 10_000;
const BUSY_CODES = ['upgrade_busy', 'upgrade_dirty', 'upgrade_branch'];
export const SERVER_UPGRADE_ENV = 'LUMEN_UPGRADE_FROM_SERVER';

export function isServerUpgrade(env = process.env) {
  return env[SERVER_UPGRADE_ENV] === '1';
}

const launchError = () => new LumenError('upgrade_start_failed', 500);

export function launchUpgrade(home: string): Promise<void> {
  return new Promise((resolve, reject) => {
    let ready = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const child = Bun.spawn([process.execPath, cliEntry, 'upgrade'], {
      cwd: checkout,
      env: { ...process.env, LUMEN_HOME: home, [SERVER_UPGRADE_ENV]: '1' },
      detached: true,
      stdio: ['ignore', 'ignore', 'ignore'],
      ipc(message, subprocess) {
        if (message === 'upgrade_ready' && !ready) {
          ready = true;
          clearTimeout(timer);
          resolve();
          // The server must finish sending the response before the child stops it.
          setTimeout(() => {
            try {
              subprocess.send('upgrade_proceed');
            } catch {
              // The child exited before it could begin.
            }
          }, 100).unref();
          subprocess.unref();
        } else if (typeof message === 'string' && BUSY_CODES.includes(message)) {
          clearTimeout(timer);
          reject(new LumenError(message, 409));
        }
      },
      onDisconnect() {
        clearTimeout(timer);
        if (!ready) reject(launchError());
      },
    });
    timer = setTimeout(() => {
      // A child still starting has not been authorised to change the checkout.
      child.disconnect();
      reject(launchError());
    }, START_TIMEOUT);
  });
}

/** The child acknowledges the request only after taking the CLI's checkout lock. */
export function waitForUpgradeRequest() {
  return new Promise<void>((resolve, reject) => {
    const disconnected = () => finish(launchError());
    const message = (value: unknown) => {
      if (value === 'upgrade_proceed') finish();
    };
    const finish = (error?: LumenError) => {
      clearTimeout(timer);
      process.off('message', message);
      process.off('disconnect', disconnected);
      if (error) reject(error);
      else {
        process.disconnect?.();
        resolve();
      }
    };
    const timer = setTimeout(disconnected, START_TIMEOUT);
    process.on('message', message);
    process.on('disconnect', disconnected);
    if (!process.connected || !process.send) finish(launchError());
    else process.send('upgrade_ready');
  });
}

export function reportUpgradeLaunchError(error: unknown) {
  if (isServerUpgrade() && process.connected && error instanceof LumenError && BUSY_CODES.includes(error.code)) {
    process.send?.(error.code);
  }
}
