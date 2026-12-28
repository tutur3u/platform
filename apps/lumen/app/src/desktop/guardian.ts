import { spawn } from 'node:child_process';
import { closeSync, lstatSync, openSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DATABASE_MISSING_EXIT } from '../db/missing';

/** The command with which the Mac app starts its own executable. It is not for people, so the help leaves it out. */
export const GUARD_COMMAND = 'desktop-guardian';

/**
 * Runs Lumen for the window of the Mac app, and ends it with the window. The end of the private pipe
 * also covers a window that was killed.
 */
export function guardService([port = '0', keychain, log]: string[], program = process.execPath) {
  // Errors only: what Lumen prints otherwise holds the link that opens this session.
  let errors: number | 'ignore' = 'ignore';
  if (log) {
    const existing = lstatSync(log, { throwIfNoEntry: false });
    if (!existing) errors = openSync(log, 'wx', 0o600);
    else {
      // The native parent reserves this file. Never reopen a supplied path for writing.
      if (!process.env.LUMEN_HOME || log !== join(dirname(process.env.LUMEN_HOME), 'engine.log') ||
          !existing.isFile() || existing.nlink !== 1 || existing.size !== 0) throw new Error('Invalid log');
    }
  }
  const { HOME, LUMEN_HOME, TMPDIR, LUMEN_OFFLINE } = process.env;
  const service = spawn(program, ['start', '--port', port, '--no-open'], {
    cwd: '/', detached: true, stdio: ['ignore', 'ignore', errors],
    // Only the installed app may reach the person's keychain; disposable profiles never do.
    env: { HOME, LUMEN_HOME, TMPDIR, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', ...(keychain !== 'keychain' && { LUMEN_KEYCHAIN: 'off' }), ...(LUMEN_OFFLINE !== undefined && { LUMEN_OFFLINE }) },
  });
  if (typeof errors === 'number') closeSync(errors);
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
