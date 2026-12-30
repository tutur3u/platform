// The app of this release with its fixes, for the tests that read it. Made once.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appRoot } from './app-fixture.mjs';
import { applyFixes } from './fixes.mjs';
import { copySource } from './make.mjs';

let made;
export function fixedApp() {
  if (made) return made;
  const temp = mkdtempSync(join(tmpdir(), 'stable-fixed-'));
  process.on('exit', () => rmSync(temp, { recursive: true, force: true }));
  const folder = copySource(appRoot, join(temp, 'app'));
  applyFixes(folder);
  made = folder;
  return made;
}
