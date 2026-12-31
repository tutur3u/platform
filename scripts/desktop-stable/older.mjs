// The older app of an update check: exactly the zip that people have, and a
// program that looks for updates where the release will be.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LISTS, PUBLIC } from './contract.mjs';
import { assertFile } from './transport.mjs';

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
  const lists = text.match(/[^\s`'"]*releases\.json/gu) ?? [];
  assert.deepEqual(
    [...new Set(lists)],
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
