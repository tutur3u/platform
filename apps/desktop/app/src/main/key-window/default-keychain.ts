import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';

const LIMIT_MS = 10_000;
/** What `security` says when it has looked and there is no such entry. */
const NOT_FOUND = 44;

/** The keychain that macOS names in the answer of `security`. */
export const namedIn = (answer: string): string | null =>
  /^\s*"(\/.+)"\s*$/.exec(answer)?.[1] ?? null;

/**
 * Only asks: this opens, makes and changes no keychain, and macOS shows no window.
 * The engine is started with the same HOME, so it gets the same answer.
 */
const ask = (home: string, args: string[]) =>
  new Promise<{ code: unknown; out: string }>((resolve) => {
    const env = { HOME: home, LC_ALL: 'C' };
    const options = { env, timeout: LIMIT_MS };
    execFile('/usr/bin/security', args, options, (error, out) =>
      resolve({ code: error ? error.code : 0, out })
    );
  });

/**
 * Whether macOS has a keychain for this person and its file is there. Null
 * without an answer in time.
 */
export async function hasKeychain(
  home = process.env.HOME,
  platform = process.platform
): Promise<boolean | null> {
  // Elsewhere the system keeps keys in a way of its own.
  if (platform !== 'darwin') return true;
  if (!home) return false;
  const { code, out } = await ask(home, ['default-keychain']);
  // It was stopped, or never started.
  if (typeof code !== 'number') return null;
  const path = code === 0 ? namedIn(out) : null;
  if (!path) return false;
  return stat(path).then(
    (file) => file.isFile(),
    () => false
  );
}

/**
 * Whether the keychain has this entry, by its name alone: the key in it is not
 * asked for. Null without a clear answer.
 */
export async function hasEntry(
  service: string,
  account: string,
  home = process.env.HOME
): Promise<boolean | null> {
  if (!home || (await hasKeychain(home)) !== true) return null;
  const which = ['find-generic-password', '-s', service, '-a', account];
  const { code } = await ask(home, which);
  return code === 0 ? true : code === NOT_FOUND ? false : null;
}
