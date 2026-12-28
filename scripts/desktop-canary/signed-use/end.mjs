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

const MODES = {
  async network() {
    // Nothing of the app is left to use the network when it is back.
    stopApps();
    if (!(await connectionOn())) throw new Error('The network is off');
  },
  seal() {
    if (!readdirSync(PATHS.shown).length) throw new Error('Nothing to keep');
    const file = join(import.meta.dirname, '../return.agepub');
    const to = recipient(readFileSync(file, 'utf8'));
    run('tar', '-cf', PATHS.tar, '-C', PATHS.shown, '.');
    run(PATHS.age, '-r', to, '-o', PATHS.sealed, PATHS.tar);
  },
  remove() {
    stopApps();
    removeKeychain();
    const paths = [
      PATHS.root,
      PATHS.keychain,
      CANARY.app,
      CANARY.data,
      PUBLIC.app,
      PUBLIC.data,
      join(homedir(), 'Downloads', FILES.image.name),
    ];
    for (const path of paths) rmSync(path, { force: true, recursive: true });
    if (paths.some((path) => existsSync(path)))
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
