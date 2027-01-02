// A copy of the app of this release, for the tests that read it. Made once.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appRoot } from './app-fixture.mjs';
import { copySource } from './make.mjs';

let made;
export function copiedApp() {
  if (made) return made;
  const temp = mkdtempSync(join(tmpdir(), 'stable-copy-'));
  process.on('exit', () => rmSync(temp, { recursive: true, force: true }));
  made = copySource(appRoot, join(temp, 'app'));
  return made;
}
