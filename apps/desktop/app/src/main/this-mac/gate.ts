import { execFile } from 'node:child_process';
import { dirname, join } from 'node:path';
import { BUNDLE_ID } from '../config.ts';

/** Why the store and its screens stay closed. */
export type Refusal = 'source' | 'arguments' | 'signature' | 'slow';

/** Apple's chain, a Developer ID certificate, our team and this app. */
const OURS = [
  'anchor apple generic',
  `identifier "${BUNDLE_ID}"`,
  'certificate 1[field.1.2.840.113635.100.6.2.6] exists',
  'certificate leaf[field.1.2.840.113635.100.6.1.13] exists',
  'certificate leaf[subject.OU] = "8H6TTBD6T8"',
].join(' and ');

type Run = (file: string, args: string[]) => Promise<string>;

/** Without a language, `ps` writes "Ứ" as signs that no path has. */
export const LANGUAGE = { LC_ALL: 'en_US.UTF-8' };

export const run: Run = (file, args) =>
  new Promise((resolve, reject) => {
    const options = { env: LANGUAGE, timeout: 30_000 };
    execFile(file, args, options, (error, out) =>
      error ? reject(error) : resolve(out)
    );
  });

/**
 * The system puts a space between arguments, so a folder named "x --switch"
 * could make real switches look like a part of the path. A dash between two
 * spaces, as in "Apps - old", is no switch. A path with "^" or "\" is refused
 * as well. Hardly any folder has one, and the app says where to move it.
 */
const MAY_HIDE_A_SWITCH = /\s-[^ ]|[\\^]/;

/**
 * Node, Electron and the system's loader take orders from these, for example to
 * load code from another folder. No start by a person sets one. This check is
 * itself loaded code, so it stops the simple ways, not every one.
 */
const GIVES_ORDERS = /^(?:NODE|ELECTRON|DYLD)_/;

/** Asks what the system says: Electron leaves some out of its own list. */
export const commandLine = (pid: number) =>
  ['/bin/ps', ['-ww', '-o', 'args=', '-p', String(pid)]] as const;

/** Whether that answer is the app's own path and nothing else. */
export function isOnlyPath(answer: string, execPath: string): boolean {
  // macOS takes both ways to write "Ứ" for the same folder.
  const path = execPath.normalize('NFC');
  if (MAY_HIDE_A_SWITCH.test(path)) return false;
  // Exactly this text: a space at the end is an argument too.
  return answer.replace(/\n$/, '').normalize('NFC') === path;
}

/**
 * The store opens only in the released app, started with nothing but its own
 * path. One switch would otherwise let another program read everything through
 * remote debugging, and macOS would not ask. Anything unclear is a refusal.
 */
export async function refusal(
  given: {
    isPackaged: boolean;
    execPath: string;
    pid: number;
    platform: string;
    env: Record<string, string | undefined>;
  },
  ask: Run = run
): Promise<Refusal | null> {
  const { isPackaged, execPath, pid, platform, env } = given;
  if (!isPackaged || platform !== 'darwin') return 'source';
  if (Object.keys(env).some((name) => GIVES_ORDERS.test(name)))
    return 'arguments';
  try {
    const [file, args] = commandLine(pid);
    if (!isOnlyPath(await ask(file, [...args]), execPath)) return 'arguments';
  } catch {
    return 'arguments';
  }
  const bundle = join(dirname(execPath), '..', '..');
  try {
    const check = ['--verify', '--deep', '--strict', '-R', `=${OURS}`, bundle];
    await ask('/usr/bin/codesign', check);
    return null;
  } catch (error) {
    // Stopped by the time limit, so nothing is known about the app.
    const { killed } = (error ?? {}) as { killed?: boolean };
    return killed === true ? 'slow' : 'signature';
  }
}
