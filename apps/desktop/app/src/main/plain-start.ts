import { execFileSync } from 'node:child_process';
import { commandLine, isOnlyPath, LANGUAGE } from './this-mac/gate.ts';

type Ask = (file: string, args: readonly string[]) => string;
/** The start waits for it. It takes a few thousandths of a second. */
const ask: Ask = (file, args) =>
  execFileSync(file, args, {
    encoding: 'utf8',
    env: LANGUAGE,
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: 5_000,
  });

/** The installer for Windows opens the app with this word after an update. */
const AFTER_AN_UPDATE = '--updated';

/**
 * Whether the app was started without a switch. With one, another program could
 * read every page through remote debugging, so such a start gets a data folder
 * and a keychain entry of its own: nobody is signed in there, and a copy of the
 * real folder can't be opened with that entry. Two times no answer counts as a
 * switch. The app asks once and keeps to it, so nothing opens in that folder
 * because a later look had more luck.
 */
export function isPlainStart(
  given: { argv: readonly string[]; execPath: string; pid: number },
  platform: string = process.platform,
  run: Ask = ask
): boolean {
  const { argv, execPath, pid } = given;
  const isOurs = (word: string) =>
    platform === 'win32' && word === AFTER_AN_UPDATE;
  if (argv.slice(1).some((word) => word.startsWith('-') && !isOurs(word)))
    return false;
  if (platform !== 'darwin') return true;
  // A busy Mac may give no answer in time, which says nothing about the start.
  for (let tries = 0; tries < 2; tries += 1)
    try {
      const answer = run(...commandLine(pid));
      if (answer) return isOnlyPath(answer, execPath);
    } catch {}
  return false;
}
