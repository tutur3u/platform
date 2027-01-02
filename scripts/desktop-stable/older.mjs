// The older app of an update check: exactly the zip that people have, and a
// program that looks for updates where the release will be.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LISTS, PUBLIC } from './contract.mjs';
import { assertFile } from './transport.mjs';

const LIST = 'releases.json';
const EDGE = /[\s`'"]/u;

/**
 * Every word that ends in the name of a list. An archive has stretches of a
 * million characters without a space, and one pattern for the whole word starts
 * again at each of them. So this goes back from the name only.
 */
function listsIn(text) {
  const found = new Set();
  let at = text.indexOf(LIST);
  while (at !== -1) {
    const end = at + LIST.length;
    let start = at;
    while (start > 0 && !EDGE.test(text[start - 1])) start -= 1;
    found.add(text.slice(start, end));
    at = text.indexOf(LIST, end);
  }
  return [...found];
}

/**
 * The compiled app joins the address from two parts, so both have to be there,
 * and no other list of updates.
 */
export function assertFeedIn(archive, list = LISTS.older) {
  const text = Buffer.from(archive).toString('latin1');
  assert.ok(
    text.includes(`UPDATE_RELEASES_URL = '${PUBLIC.releases}'`),
    'The app has another address for updates'
  );
  assert.deepEqual(
    listsIn(text),
    [`\${UPDATE_RELEASES_URL}${list}`],
    'The app reads another list'
  );
}

export async function assertPublic(zip, older, folder) {
  await assertFile(zip, older.sha256, older.size);
  mkdirSync(folder);
  execFileSync('/usr/bin/ditto', ['-x', '-k', zip, folder]);
  const archive = 'Tuturuuu.app/Contents/Resources/app.asar';
  assertFeedIn(readFileSync(join(folder, archive)), older.list);
}
