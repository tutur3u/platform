// Usage: app.mjs source FOLDER | app.mjs sign APP ENGINE
// Makes the public app of this checkout for a trial of its pages on a hosted
// Mac, without any secret. The app and the engine get a signature without a
// certificate, so the checks of the signature ask for everything but ours. Such
// an app is never kept: it is built, used and deleted with the runner.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { treeOf } from '../desktop-stable/app-tree.mjs';
import { RELEASE } from '../desktop-stable/contract.mjs';
import { engine } from '../desktop-stable/engine.mjs';
import { copySource, makeStable } from '../desktop-stable/make.mjs';

if (process.env.GITHUB_ACTIONS !== 'true') throw new Error('Hosted Macs only');
const run = (command, ...args) =>
  execFileSync(command, args, { encoding: 'utf8', stdio: 'pipe' });
/** Apple's chain and the certificate, in the two files that ask for them. */
const OURS = [
  /^\s*'anchor apple generic',\n/gmu,
  /^\s*'certificate 1\[field[^\n]+\n/gmu,
  /^\s*'certificate leaf\[[^\n]+\n/gmu,
];
const CHECKS = { 'this-mac/gate.ts': 1, 'engine/verified-launch.ts': 2 };

const [mode, first, second] = process.argv.slice(2);
if (mode === 'source') {
  const folder = copySource('.', first);
  for (const [file, lists] of Object.entries(CHECKS)) {
    const path = join(folder, 'apps/desktop/app/src/main', file);
    let text = readFileSync(path, 'utf8');
    for (const [at, pattern] of OURS.entries()) {
      const found = text.match(pattern)?.length;
      if (found !== (at === 2 ? 2 * lists : lists))
        throw new Error(`Other checks in ${file}`);
      text = text.replace(pattern, '');
    }
    writeFileSync(path, text);
  }
  await makeStable({
    folder,
    source: process.env.GITHUB_SHA,
    version: RELEASE.version,
    inputs: { engine, tree: treeOf(folder), guard: async () => {} },
  });
} else if (mode === 'sign') {
  const inside = join(first, 'Contents/Resources/lumen/lumen');
  run('ditto', second, inside);
  run('chmod', '755', inside);
  run('codesign', '-f', '-s', '-', '-i', 'com.tuturuuu.desktop.lumen', inside);
  const shown = execFileSync(
    '/bin/sh',
    ['-c', 'codesign -d -vvv "$0" 2>&1', inside],
    { encoding: 'utf8' }
  );
  const code = shown.match(/^CDHash=([a-f0-9]{40})$/mu)[1];
  const sum = createHash('sha256').update(readFileSync(inside)).digest('hex');
  const info = join(first, 'Contents/Info.plist');
  run('plutil', '-replace', 'TuturuuuEngineSHA256', '-string', sum, info);
  run('plutil', '-replace', 'TuturuuuEngineCDHash', '-string', code, info);
  run('codesign', '-f', '--deep', '-s', '-', first);
  run('codesign', '--verify', '--deep', '--strict', first);
  if (
    !readFileSync(inside).length ||
    sum !== createHash('sha256').update(readFileSync(inside)).digest('hex')
  )
    throw new Error('The engine was signed twice');
} else throw new Error('source or sign');
console.log(`Made: ${mode}`);
