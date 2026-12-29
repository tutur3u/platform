// Only the hosted trial that checked for a fresh app and profile may remove them.
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  isThere,
  PATHS,
  removeKeychain,
  stopApps,
} from '../desktop-canary/signed-use/mac.mjs';
import { TARGET } from '../desktop-stable/made-up.mjs';

const marker = join(PATHS.root, 'idle-owner');
if (isThere(marker)) {
  if (readFileSync(marker, 'utf8') !== process.env.GITHUB_RUN_ID)
    throw new Error('Different trial owner');
  const paths = [TARGET.app, TARGET.data, PATHS.keychain, PATHS.root];
  let failed = false;
  for (const action of [
    stopApps,
    removeKeychain,
    ...paths.map(
      (path) => () => rmSync(path, { recursive: true, force: true })
    ),
  ]) {
    try {
      await action();
    } catch {
      failed = true;
    }
  }
  if (failed || paths.some(isThere))
    throw new Error('Idle trial cleanup failed');
}
