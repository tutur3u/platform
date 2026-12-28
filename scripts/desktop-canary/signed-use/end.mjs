// Usage: end.mjs network | seal | remove
// `seal` and the upload run only after `network`. `remove` runs every time.
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { FILES } from '../../lumen-packs/desktop.mjs';
import { recipient } from '../ci-transport.mjs';
import {
  CANARY,
  connectionOn,
  PATHS,
  PUBLIC,
  removeKeychain,
  run,
  stopApps,
} from './mac.mjs';

const tries = async (action) => {
  try {
    await action();
    return true;
  } catch {
    return false;
  }
};

const MODES = {
  async network() {
    // Nothing of the app may be left to use the network when it is back. The
    // network comes back in any case, or GitHub would never hear of a failure.
    const areGone = await tries(stopApps);
    const isOn = await connectionOn();
    if (!areGone || !isOn) throw new Error('The app is left, or no network');
  },
  seal() {
    if (!readdirSync(PATHS.shown).length) throw new Error('Nothing to keep');
    const file = join(import.meta.dirname, '../return.agepub');
    const to = recipient(readFileSync(file, 'utf8'));
    run('tar', '-cf', PATHS.tar, '-C', PATHS.shown, '.');
    run(PATHS.age, '-r', to, '-o', PATHS.sealed, PATHS.tar);
  },
  async remove() {
    // Each on its own: what fails must not keep the others from being removed.
    const done = [await tries(stopApps), await tries(removeKeychain)];
    const paths = [
      PATHS.root,
      PATHS.keychain,
      CANARY.app,
      CANARY.data,
      PUBLIC.app,
      PUBLIC.data,
      join(homedir(), 'Downloads', FILES.image.name),
    ];
    for (const path of paths)
      done.push(
        await tries(() => rmSync(path, { force: true, recursive: true }))
      );
    if (done.includes(false) || paths.some((path) => existsSync(path)))
      throw new Error('Something is left');
  },
};

const mode = process.argv[2];
try {
  await MODES[mode]();
  console.log(`PASS ${mode}`);
} catch {
  // What a command said stays out of the public log.
  console.log(`FAIL ${mode}`);
  process.exitCode = 1;
}
