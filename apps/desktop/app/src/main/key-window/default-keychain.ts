import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';

const LIMIT_MS = 10_000;

/** The keychain that macOS names in the answer of `security`. */
export const namedIn = (answer: string): string | null =>
  /^\s*"(\/.+)"\s*$/.exec(answer)?.[1] ?? null;

/**
 * Whether macOS has a keychain for this person and its file is there. It is only
 * asked: this opens, makes and changes none, and macOS shows no window. The engine
 * is started with the same HOME, so it gets the same answer.
 */
export async function hasKeychain(
  home = process.env.HOME,
  platform = process.platform
): Promise<boolean> {
  // Elsewhere the system keeps keys in a way of its own.
  if (platform !== 'darwin') return true;
  if (!home) return false;
  const answer = await new Promise<string>((resolve) => {
    execFile(
      '/usr/bin/security',
      ['default-keychain'],
      { env: { HOME: home, LC_ALL: 'C' }, timeout: LIMIT_MS },
      (error, out) => resolve(error ? '' : out)
    );
  });
  const path = namedIn(answer);
  if (!path) return false;
  return stat(path).then(
    (file) => file.isFile(),
    () => false
  );
}
