import { Database } from 'bun:sqlite';
import { readFileSync, realpathSync, rmSync } from 'node:fs';
import { uptime } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { standalone } from './standalone';
import { macProcessArgs } from './cli-macos-process';
import { windowsMatches, windowsProcess } from './desktop/windows-runtime';
import { LumenError } from './errors';
import { ensurePrivateDir } from './paths';
import { withFileLockAsync } from './secrets/file-lock';
import { writePrivateFile } from './server/token';

export interface Instance {
  pid: number;
  port: number;
  open: boolean;
  startedAt: string;
}

export const checkout = resolve(import.meta.dir, '..');
const relativeEntry = 'src/cli.ts';
export const cliEntry = process.platform === 'win32' ? join(checkout, relativeEntry) : relativeEntry;
const pidPath = (home: string) => join(home, 'lumen.pid');
const instanceLockPath = (home: string) => join(realpathSync(home), 'lumen.instance.lock');

export function readInstance(home: string): Instance | null {
  let contents: string;
  try {
    contents = readFileSync(pidPath(home), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  try {
    const instance = JSON.parse(contents) as Instance | null;
    if (instance && Number.isSafeInteger(instance.pid) && instance.pid > 1 &&
      Number.isInteger(instance.port) && instance.port > 0 && instance.port <= 65535 &&
      typeof instance.open === 'boolean' && typeof instance.startedAt === 'string' &&
      Number.isFinite(Date.parse(instance.startedAt))) return instance;
  } catch {
    // A valid record is required before looking up a process.
  }
  throw new LumenError('invalid_pid_file', 500, 'The Lumen PID file is damaged. Check that Lumen is stopped before removing it.');
}

export function writeInstance(home: string, instance: Instance) {
  writePrivateFile(pidPath(home), JSON.stringify(instance) + '\n');
}

export function removeInstance(home: string, instance: Instance) {
  const current = readInstance(home);
  if (current?.pid === instance.pid && current.startedAt === instance.startedAt) {
    rmSync(pidPath(home), { force: true });
  }
}

function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // A process of another user, or of the system, may not be signalled, but it is there.
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

function ps(pid: number, ...columns: string[]) {
  const result = Bun.spawnSync(['/bin/ps', '-ww', '-p', String(pid), ...columns.flatMap((column) => ['-o', `${column}=`])], {
    env: { LC_ALL: 'C', TZ: 'UTC' }, stdout: 'pipe', stderr: 'ignore',
  });
  if (result.exitCode !== 0 && alive(pid)) {
    throw new LumenError('upgrade_pid_lookup', 500, 'Could not verify the running Lumen process.');
  }
  return result.stdout.toString().trim();
}

export function processStartedAt(pid: number) {
  if (process.platform === 'win32') return windowsProcess(pid)?.startedAt ?? null;
  const time = Date.parse(`${ps(pid, 'lstart')} UTC`);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function macCwd(pid: number) {
  const result = Bun.spawnSync(['/usr/sbin/lsof', '-nP', '-a', '-p', String(pid), '-d', 'cwd', '-F0n'], {
    stdout: 'pipe', stderr: 'ignore',
  });
  return result.stdout.toString().split('\0').find((field) => field.startsWith('n'))?.slice(1);
}

function processArgs(pid: number) {
  if (process.platform === 'darwin') return macProcessArgs(pid);
  if (process.platform === 'linux') {
    const proc = `/proc/${pid}`;
    return {
      executable: realpathSync(join(proc, 'exe')),
      args: readFileSync(join(proc, 'cmdline'), 'utf8').split('\0'),
    };
  }
  return null;
}

export function standaloneStart(executable: string, args: string[] | string, current = process.execPath) {
  const windows = typeof args === 'string';
  const starts = windows ? /^(?:"[^"]+"|[^\s"]+)\s+(?:start|"start")(?=\s|$)/.test(args) : args[1] === 'start';
  if (!starts) return false;
  const canonical = (file: string) => {
    const path = realpathSync.native(file);
    return windows ? path.toLowerCase() : path;
  };
  return canonical(executable) === canonical(current);
}

/** Confirms the executable and entry point before a PID record can authorize a signal. */
function isLumenCommand(pid: number, repo: string) {
  try {
    if (standalone && process.platform === 'win32') {
      const info = windowsProcess(pid);
      return !!info?.executable && !!info.command && standaloneStart(info.executable, info.command);
    }
    if (process.platform === 'win32') return windowsMatches(pid, join(repo, relativeEntry));
    const command = processArgs(pid);
    if (standalone) return !!command && standaloneStart(command.executable, command.args);
    if (!command || basename(command.executable) !== 'bun') return false;
    const [, ...args] = command.args;
    let index = 0;
    while (args[index]?.startsWith('--env-file=') || args[index] === '--no-env-file') index++;
    if (args[index] === 'run') index++;
    const script = args[index];
    if (!script || args[index + 1] !== 'start') return false;
    const cwd = script.startsWith('/') ? '/' : process.platform === 'darwin' ? macCwd(pid) : realpathSync(`/proc/${pid}/cwd`);
    return !!cwd && realpathSync(resolve(cwd, script)) === join(realpathSync(repo), relativeEntry);
  } catch (error) {
    if (!alive(pid)) return false;
    throw error;
  }
}

export const instanceRuntime = {
  read: readInstance,
  remove: removeInstance,
  alive,
  startedAt: processStartedAt,
  matches: isLumenCommand,
  signal(pid: number) {
    try {
      process.kill(pid, 'SIGTERM');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
    }
  },
  now: () => performance.now(),
  sleep: Bun.sleep,
};

export type InstanceRunner = typeof instanceRuntime;

export function findInstance(home: string, repo: string, run: InstanceRunner) {
  const instance = run.read(home);
  if (!instance) return null;
  if (!run.alive(instance.pid)) {
    run.remove(home, instance);
    return null;
  }
  const startedAt = run.startedAt(instance.pid);
  if (startedAt && startedAt !== instance.startedAt) {
    run.remove(home, instance);
    return null;
  }
  if (!startedAt && run.alive(instance.pid)) {
    throw new LumenError('upgrade_pid_lookup', 500, 'Could not verify the start time of the running Lumen process.');
  }
  if (!startedAt) {
    run.remove(home, instance);
    return null;
  }
  if (!run.matches(instance.pid, repo)) {
    if (!run.alive(instance.pid)) {
      run.remove(home, instance);
      return null;
    }
    throw new LumenError('upgrade_foreign_process', 409, 'The Lumen PID file names a different process. Check which Lumen instance is using this data folder.');
  }
  return instance;
}

export async function stopInstance(home: string, repo: string, instance: Instance, run: InstanceRunner) {
  // Repeat the check just before the signal in case the PID was reused.
  const current = findInstance(home, repo, run);
  if (!current) return;
  if (current.pid !== instance.pid || current.startedAt !== instance.startedAt) {
    throw new LumenError('upgrade_instance_changed', 409, 'The running Lumen instance changed during the upgrade.');
  }
  if (run.startedAt(instance.pid) !== instance.startedAt) {
    throw new LumenError('upgrade_instance_changed', 409, 'The running Lumen instance changed during the upgrade.');
  }
  run.signal(instance.pid);
  const deadline = run.now() + 10_000;
  while (run.alive(instance.pid)) {
    const startedAt = run.startedAt(instance.pid);
    if (startedAt && startedAt !== instance.startedAt) break;
    const remaining = deadline - run.now();
    if (remaining <= 0) throw new LumenError('upgrade_stop_timeout', 500, 'Lumen did not stop within 10 seconds.');
    await run.sleep(Math.min(remaining, 100));
  }
  run.remove(home, instance);
}

/**
 * One start, command or upgrade at a time in a data folder. An upgrade starts Lumen again while it holds
 * the lock, and that copy can outlive it, so an upgrade is not `alone`.
 */
export async function withInstanceLock<T>(home: string, action: () => Promise<T>, alone = false) {
  ensurePrivateDir(home);
  return withUpgradeLock(instanceLockPath(home), action, alone);
}

// Only a child of the upgrade process holding this data folder's lock can
// migrate or start while the lock is held.
export function isUpgradeChild(home: string) {
  if (process.env.LUMEN_UPGRADE_PARENT !== String(process.ppid)) return false;
  const lock = JSON.parse(readFileSync(instanceLockPath(home), 'utf8')) as { pid?: number };
  return lock.pid === process.ppid;
}

/**
 * Whether the lock can no longer protect anything: its process is gone, and so is every copy of Lumen it
 * started. The mark `alone` rules such a copy out. An upgrade's lock, and any lock of a Lumen from before
 * the mark, count until the computer has restarted. After that its number may belong to a later process.
 */
function left(path: string) {
  try {
    const { pid, at, alone } = JSON.parse(readFileSync(path, 'utf8')) as { pid?: unknown; at?: unknown; alone?: unknown };
    if (!Number.isSafeInteger(pid) || (pid as number) < 1 || typeof at !== 'number' || !Number.isFinite(at)) return false;
    const restarted = Date.now() - uptime() * 1_000 > at + 60_000;
    if (!alive(pid as number)) return restarted || alone === true;
    if (!restarted) return false;
    const started = pid === process.pid ? performance.timeOrigin : Date.parse(processStartedAt(pid as number) ?? '');
    return started > at;
  } catch {
    // A lock that cannot be read is left for a person to judge.
    return false;
  }
}

/**
 * Quitting, a power cut or an update that is stopped can leave a lock behind. Nothing else removes a lock
 * that is not its own, an older Lumen included, and the system lets one process at a time past
 * `BEGIN EXCLUSIVE` and lets go when that process ends. So the lock looked at here is the one removed.
 */
function clearLeft(path: string) {
  if (!left(path)) return;
  const guard = new Database(`${path}.clear`, { create: true });
  try {
    guard.run('PRAGMA busy_timeout = 2000');
    guard.run('BEGIN EXCLUSIVE');
    if (left(path)) rmSync(path, { force: true });
  } finally {
    guard.close();
  }
}

export async function withUpgradeLock<T>(path: string, action: () => Promise<T>, alone = false) {
  try {
    clearLeft(path);
  } catch {
    // Then the lock stays, and taking it says so.
  }
  try {
    return await withFileLockAsync(path, action, { waitMs: 0, alone });
  } catch (error) {
    if (!(error instanceof LumenError) || error.code !== 'key_file_busy') throw error;
    throw new LumenError('upgrade_busy', 409, `Lumen is starting or upgrading. If nothing is running, restart the computer or check the lock at ${path}.`);
  }
}
