// Usage: old-app.mjs, in a run that signs the older app for the update test.
// Gives this checkout the number before the first public one. Nothing else in
// the app is different, so the test shows what a person's copy does.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildOf, VERSION } from './app-info.mjs';

export const OLD_VERSION = '0.9.9';

/** Exactly one place in each file names it, or nothing is written. */
export function renumber(text, name, from, to) {
  const parts = text.split(`"${name}": "${from}"`);
  if (parts.length !== 2) throw new Error(`No single ${name} is ${from}`);
  return parts.join(`"${name}": "${to}"`);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (process.env.GITHUB_ACTIONS !== 'true')
    throw new Error('This changes the checkout: only for a run at GitHub');
  const root = join(import.meta.dirname, '../../apps/desktop/app');
  for (const [file, name, from, to] of [
    ['package.json', 'version', VERSION, OLD_VERSION],
    [
      'packaging/electron-builder.json',
      'buildVersion',
      buildOf(VERSION),
      buildOf(OLD_VERSION),
    ],
  ]) {
    const path = join(root, file);
    const text = await readFile(path, 'utf8');
    await writeFile(path, renumber(text, name, from, to));
  }
  console.log(`This run makes ${OLD_VERSION} for the update test`);
}
