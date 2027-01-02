// Usage: licences.mjs APP. Runs the licence check of a release on the app of a
// trial, and names each licence text that the public 1.1.1 does not have.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { OLDER } from '../desktop-stable/contract.mjs';
import { engine } from '../desktop-stable/engine.mjs';
import { sha256 } from '../desktop-stable/inspect.mjs';
import {
  blocksOf,
  checkApp,
  readApp,
} from '../desktop-stable/licence-check.mjs';

const [app] = process.argv.slice(2);
const folder = join(process.env.RUNNER_TEMP, 'public-app');
const zip = `${folder}.zip`;
const response = await fetch(
  'https://tuturuuu.com/desktop/download/1.1.1/Tuturuuu-macos-arm64.zip'
);
writeFileSync(zip, Buffer.from(await response.arrayBuffer()));
if (sha256(readFileSync(zip)) !== OLDER['1.1.1'].sha256)
  throw new Error('This is not the public 1.1.1');
mkdirSync(folder);
execFileSync('ditto', ['-x', '-k', zip, folder]);
const before = blocksOf(readApp(join(folder, 'Tuturuuu.app'), '').notices);
const facts = readApp(app, engine.sha256);
const now = blocksOf(facts.notices);
const texts = new Set(before.map(({ sum }) => sum));
const names = new Set(before.flatMap((block) => block.names));
console.log(`${before.length} texts in 1.1.1, ${now.length} here`);
for (const { names: here, sum } of now) {
  const fresh = here.filter((name) => !names.has(name));
  if (!texts.has(sum)) console.log(`NEW TEXT ${here.join(' | ')}`);
  else if (fresh.length)
    console.log(`same text, new name ${fresh.join(' | ')}`);
}
checkApp(facts);
console.log('PASS licences and library sources');
