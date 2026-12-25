import { spawn } from 'node:child_process';
import { openSync } from 'node:fs';
import { DATABASE_MISSING_EXIT } from '../db/missing';

/** The command with which the Mac app starts its own executable. It is not for people, so the help leaves it out. */
export const GUARD_COMMAND = 'desktop-guardian';

/**
 * Runs Lumen for the window of the Mac app, and ends it with the window. The end of the private pipe
 * also covers a window that was killed.
 */
export function guardService([port = '0', keychain, log]: string[]) {
  // Errors only: what Lumen prints otherwise holds the link that opens this session.
  const errors = log ? openSync(log, 'w', 0o600) : 'ignore';
  const { HOME, LUMEN_HOME, TMPDIR } = process.env;
  const service = spawn(process.execPath, ['start', '--port', port, '--no-open'], {
    cwd: '/', detached: true, stdio: ['ignore', 'ignore', errors],
    // Only the installed app may reach the person's keychain; disposable profiles never do.
    env: { HOME, LUMEN_HOME, TMPDIR, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', ...(keychain !== 'keychain' && { LUMEN_KEYCHAIN: 'off' }) },
  });
  let closing = false;
  const group = (signal: NodeJS.Signals) => {
    if (!service.pid) return;
    try {
      process.kill(-service.pid, signal);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
    }
  };
  const stop = () => {
    if (closing) return;
    closing = true;
    group('SIGTERM');
    setTimeout(() => group('SIGKILL'), 2500).unref();
  };
  process.stdin.on('end', stop).on('error', stop).resume();
  process.on('SIGTERM', stop).on('SIGINT', stop);
  process.stdout.on('error', stop);
  service.once('spawn', () => process.stdout.write(`${service.pid}\n`));
  service.once('error', () => process.exit(1));
  service.once('exit', (code) => {
    group('SIGKILL');
    process.exit(closing ? 0 : code === DATABASE_MISSING_EXIT ? code : 1);
  });
}
