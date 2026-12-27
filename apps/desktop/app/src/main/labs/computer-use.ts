import { execFile } from 'node:child_process';
import {
  closeSync,
  constants,
  fstatSync,
  ftruncateSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import type { MenuItemConstructorOptions } from 'electron';
import { isLocked, lockTurn, onLockNews } from '../lock/state.ts';
import { LANGUAGE, run } from '../this-mac/gate.ts';

// Only the reviewed Developer ID helper may be pinned here. A development
// signature cannot attest the parent of a packaged Canary.
const HELPER_CDHASH: string | null = null;
const NAME = 'Tuturuuu Computer Use.app';

type Options = {
  bundle: string;
  packaged: boolean;
  plain: boolean;
  appData: string;
  refused(): Promise<string | null>;
  blocked(): boolean;
  changed(): void;
  failed(): void;
};

/** Removes the marker of an ended session, and refuses any other file. */
function clearMarker(path: string, uid: number) {
  let file: number;
  try {
    file = openSync(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  try {
    const info = fstatSync(file);
    if (
      !info.isFile() ||
      info.uid !== uid ||
      info.nlink !== 1 ||
      info.size > 15
    )
      throw new Error('Unexpected helper marker');
    const pid = readFileSync(file, 'utf8');
    if (pid !== '') {
      if (!/^[1-9]\d{0,8}$/.test(pid)) throw new Error('Invalid helper marker');
      try {
        process.kill(Number(pid), 0);
        throw new Error('Another session is active');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
      }
    }
    const current = lstatSync(path);
    if (current.ino !== info.ino || current.dev !== info.dev)
      throw new Error('Helper marker changed');
    unlinkSync(path);
  } finally {
    closeSync(file);
  }
}

/** Hold the actual file open so Stop can invalidate it even after a rename. */
export function unlock(folder: string): () => void {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const dir = lstatSync(folder);
  if (!dir.isDirectory() || dir.uid !== process.getuid?.() || dir.mode & 0o022)
    throw new Error('Unsafe helper directory');
  const path = join(folder, 'unlocked');
  clearMarker(path, dir.uid);
  const fd = openSync(path, 'wx', 0o600);
  const stop = () => {
    try {
      const held = fstatSync(fd);
      try {
        ftruncateSync(fd, 0);
      } finally {
        const current = lstatSync(path, { throwIfNoEntry: false });
        if (current?.ino === held.ino && current.dev === held.dev)
          unlinkSync(path);
      }
    } finally {
      closeSync(fd);
    }
  };
  try {
    const pid = String(process.pid);
    if (writeSync(fd, pid) !== pid.length) throw new Error('Incomplete marker');
    return stop;
  } catch (error) {
    stop();
    throw error;
  }
}

type Driver = {
  verify(): Promise<void>;
  unlock(): () => void;
  openUntilExit(): Promise<void>;
  blocked(): boolean;
  changed(): void;
  failed(): void;
};

const words = {
  en: ['Computer use…', 'Stop computer use'],
  vi: ['Sử dụng máy tính…', 'Dừng sử dụng máy tính'],
} as const;

/** Labs grants a menu entry for this session. Only the native helper can
 * choose Read only or Full access. No request or keystroke crosses this API. */
export function session(driver: Driver) {
  let enabled = false;
  let busy = false;
  let closed = false;
  let generation = 0;
  let revoke: (() => void) | undefined;

  function stop() {
    generation++;
    const end = revoke;
    revoke = undefined;
    try {
      end?.();
    } catch {
      closed = true;
      enabled = false;
      driver.failed();
    }
  }
  const unwatch = onLockNews(() => {
    if (isLocked()) stop();
  });
  async function start() {
    if (closed || !enabled || busy || isLocked() || driver.blocked()) return;
    const ticket = generation;
    const turn = lockTurn();
    busy = true;
    driver.changed();
    try {
      await driver.verify();
      if (
        ticket !== generation ||
        turn !== lockTurn() ||
        isLocked() ||
        driver.blocked()
      )
        return;
      revoke = driver.unlock();
      await driver.openUntilExit();
    } catch {
      if (ticket === generation) {
        stop();
        if (!closed) driver.failed();
      }
    } finally {
      stop();
      busy = false;
      if (!closed) driver.changed();
    }
  }
  return {
    get blocksUpdate() {
      return busy || closed || !!revoke;
    },
    get enabled() {
      return enabled;
    },
    turn(on: boolean) {
      if (on && (closed || isLocked() || driver.blocked())) return false;
      enabled = on;
      if (!on) stop();
      driver.changed();
      return true;
    },
    start,
    stop,
    close() {
      closed = true;
      enabled = false;
      unwatch();
      stop();
    },
    items(language: keyof typeof words): MenuItemConstructorOptions[] {
      if (!enabled) return [];
      const [label, cancel] = words[language];
      return [
        { label, enabled: !busy, click: () => void start() },
        { label: cancel, click: stop },
      ];
    },
  };
}

export function computerUse(options: Options) {
  const hash = HELPER_CDHASH;
  if (
    !hash ||
    !/^[a-f0-9]{40}$/.test(hash) ||
    !options.packaged ||
    !options.plain ||
    !options.bundle.endsWith('.canary') ||
    process.platform !== 'darwin' ||
    process.arch !== 'arm64' ||
    !(Number.parseInt(process.getSystemVersion(), 10) >= 27)
  )
    return null;
  const helpers = join(dirname(process.execPath), '..', 'Helpers');
  const path = join(helpers, NAME);
  const id = options.bundle + '.computer-use';
  const rule = [
    'anchor apple generic',
    `identifier "${id}"`,
    'certificate 1[field.1.2.840.113635.100.6.2.6] exists',
    'certificate leaf[subject.OU] = "8H6TTBD6T8"',
    'certificate leaf[field.1.2.840.113635.100.6.1.13] exists',
    `cdhash H"${hash}"`,
  ].join(' and ');
  return session({
    ...options,
    async verify() {
      if (await options.refused()) throw new Error('Untrusted parent');
      if (!lstatSync(helpers).isDirectory() || !lstatSync(path).isDirectory())
        throw new Error('Missing helper');
      await run('/usr/bin/codesign', [
        '--verify',
        '--deep',
        '--strict',
        '-R',
        '=' + rule,
        path,
      ]);
    },
    unlock: () => unlock(join(options.appData, id)),
    // Wait for the previous helper to exit before granting another session.
    openUntilExit: () =>
      new Promise<void>((resolve, reject) => {
        execFile('/usr/bin/open', ['-W', path], { env: LANGUAGE }, (error) =>
          error ? reject(error) : resolve()
        );
      }),
  });
}
