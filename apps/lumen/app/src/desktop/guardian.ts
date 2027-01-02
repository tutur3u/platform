import { spawn } from 'node:child_process';
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { dataExit } from '../db/missing';

/** The command with which the Mac app starts its own executable. It is not for people, so the help leaves it out. */
export const GUARD_COMMAND = 'desktop-guardian';

// Existing reservations are read-only. A rename after validation must never
// redirect the check to another file or make it a child output stream.
export function openReservedLog(log: string) {
  if (!process.getuid || !constants.O_NOFOLLOW) throw new Error('Invalid log');
  const fd = openSync(log, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const file = fstatSync(fd);
    if (!file.isFile() || file.uid !== process.getuid() || (file.mode & 0o7777) !== 0o600 ||
        file.nlink !== 1 || file.size !== 0) throw new Error('Invalid log');
    return fd;
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}

function errorStream(log: string, home?: string) {
  try {
    return openSync(log, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || !home ||
        log !== join(dirname(home), 'engine.log')) throw error;
  }
  const fd = openReservedLog(log);
  try {
    if (readSync(fd, Buffer.alloc(1), 0, 1, 0) !== 0) throw new Error('Invalid log');
  } finally { closeSync(fd); }
  return 'ignore' as const;
}

/**
 * Runs Lumen for the window of the Mac app, and ends it with the window. The end of the private pipe
 * also covers a window that was killed.
 */
export function guardService([port = '0', keychain, log]: string[], program = process.execPath) {
  // Errors only: what Lumen prints otherwise holds the link that opens this session.
  const { HOME, LUMEN_HOME, TMPDIR, LUMEN_OFFLINE, LUMEN_BACKGROUND } = process.env;
  const errors = log ? errorStream(log, LUMEN_HOME) : 'ignore';
  const service = spawn(program, ['start', '--port', port, '--no-open'], {
    cwd: '/', detached: true, stdio: ['ignore', 'ignore', errors],
    // Only the installed app may reach the person's keychain; disposable profiles never do.
    env: { HOME, LUMEN_HOME, TMPDIR, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', ...(keychain !== 'keychain' && { LUMEN_KEYCHAIN: 'off' }), ...(LUMEN_OFFLINE !== undefined && { LUMEN_OFFLINE }), ...(LUMEN_BACKGROUND === '1' && { LUMEN_BACKGROUND }) },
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
    process.exit(closing ? 0 : dataExit(code) ? code : 1);
  });
}
