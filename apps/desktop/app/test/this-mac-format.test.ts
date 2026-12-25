import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  type Db,
  examine,
  FORMAT,
  memoryDatabase,
  meta,
  openDatabase,
} from '../src/main/this-mac/database.ts';
import { exportText } from '../src/main/this-mac/export.ts';
import { importFile, readExport } from '../src/main/this-mac/import.ts';
import { aMac, temporary } from './this-mac-help.ts';

// Made once, on 23 December 2026, with everything invented, and never made
// again: planners like these are on people's Macs. If a test here fails, an
// update of the database module or of the app can't read them any more.
const example = (name: string) =>
  fileURLToPath(new URL(`./example-format-1/${name}`, import.meta.url));
const key = createHash('sha256').update('Example for tests').digest();
const PLACE = '00000000-0000-4000-8000-00000000000a';

test('a planner of format 1 still opens, with everything in it', (t) => {
  const path = join(temporary(t), 'mac.db');
  copyFileSync(example('mac.db'), path);
  const db = openDatabase(path, key);
  t.after(() => db.close());
  const found = examine(db, PLACE);
  assert.ok(found.state === 'good');
  assert.equal(found.entries, 4);
  const at = new Date(Date.UTC(2026, 11, 24));
  assert.deepEqual(readExport(example('export.jsonl')).lists.length, 3);
  const text = exportText(db, at)
    .split('\n')
    .map((row) => row && JSON.parse(row));
  const before = readExport(example('export.jsonl'));
  assert.equal(text[0].version, 1);
  assert.deepEqual(
    text
      .filter(({ task }) => task)
      .map(({ task }) => task.name)
      .sort(),
    before.tasks.map(({ fields }) => fields.name).sort()
  );
});

test('a new planner is made exactly as the example was', (t) => {
  const path = join(temporary(t), 'mac.db');
  copyFileSync(example('mac.db'), path);
  const old = openDatabase(path, key);
  t.after(() => old.close());
  const fresh = memoryDatabase();
  t.after(() => fresh.close());
  const made = (db: Db) =>
    db
      .prepare('SELECT type, name, sql FROM sqlite_schema ORDER BY type, name')
      .all();
  // Another form needs a higher format, a way from this one and a review.
  assert.equal(FORMAT, 1);
  assert.equal(meta(old, 'format'), '1');
  assert.deepEqual(made(fresh), made(old));
});

test('an export of format 1 still comes back whole', async (t) => {
  const { store } = await (await aMac(t)).begin();
  const file = readExport(example('export.jsonl'));
  const counts = importFile(
    store,
    file,
    { broughtBack: true, copies: true },
    () => {}
  );
  assert.deepEqual([counts.added, counts.trash], [4, 1]);
  assert.deepEqual(
    store
      .all('event')
      .map(({ title }) => title)
      .sort(),
    ['Khám răng 🦷', 'New Year']
  );
});
