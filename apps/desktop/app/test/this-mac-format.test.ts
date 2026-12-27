import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { examine, openDatabase } from '../src/main/this-mac/database.ts';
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

type Line = Record<string, Record<string, unknown>>;
const linesOf = (text: string): Line[] =>
  text
    .trimEnd()
    .split('\n')
    .slice(1)
    .map((line) => JSON.parse(line));
/** Each entry by its kind and its ID. */
const byId = (lines: Line[]) =>
  new Map(
    lines.flatMap((line) =>
      Object.entries(line).map(([kind, entry]) => [
        `${kind} ${entry.id}`,
        entry,
      ])
    )
  );
/** An import gives these anew, or puts the entry into a list that is there. */
const ANEW = ['changed_at', 'deleted_at', 'position', 'list'];

// Made once, on 24 December 2026, by the first app that people got (commit
// cc1a2eb9b14). Each has a task, an event, and the entries of its own app: one
// that was changed and one in the trash.
const MADE: [format: number, entries: number, planner: string, file: string][] =
  [
    [
      2,
      4,
      'b446c63b86e9778ba531f46ff0b154aa78d6011df91a13a9b719917a40ba8f42',
      '633af4a538ff3d209bf6a348c29873ee89897791854ee67f0d3af2a395d27e6e',
    ],
    [
      3,
      4,
      '9e9a859b27bb10aed6b5241b1f0151fac9c184d4b6ed9c67f5d8164bfdfcdd32',
      'aac46b38b530a246b64058f34d4bb2aab685cc37ba096cc2550fef1fe9c66a04',
    ],
    [
      4,
      4,
      '188440185ea69f4a3301feaa011b134d460c5c13bb5f99a4904272e34f769304',
      'd93eaf664bfe2465df2bca65eeb52f0cb748e1518e3d411ae1594612d469f81a',
    ],
    [
      5,
      4,
      '63479423466d39b2e2601b60c806c43e3fef78279bad87c2a2a103d871ff0b42',
      '66d6a0434288004d7bb840ffc2de0559cae8a68f5611a6ae769da30b76828723',
    ],
    [
      6,
      4,
      '62a199ebcb9b4f4350404aa67b2284e891b756de96244b01c3aa0013ebac0b8a',
      'b2103a481c42657114b16ce464a7ea4ae99426c1236150e3837f5f204f211b69',
    ],
    [
      7,
      4,
      '8828545315876260d4edb76ba2bae56b6ebb4c7f5d099b6c2a9ed8ab969e17dc',
      '0f65406c84f7eab309eb9a141397e51d163440949afb8bc19eeb1b29852941a1',
    ],
    [
      8,
      4,
      '3a1378fd4d85d607de520423e04245559c25ab318a61c03d9a1f120242b43ebd',
      '6fba6a2c5b6d404603519e2156d04e79f7224a81461e025bdebac39ae958bfa2',
    ],
    [
      9,
      6,
      '0f6186844b5c691947ff2fd0ab0991769ec31fd008a5a682166b0bc427c4fd3e',
      '7039059fd661c3919009425594f9fd1bfbbb56af615797637c90b2ad4c8a11a7',
    ],
  ];
for (const [format, entries, planner, file] of MADE) {
  const at = (name: string) =>
    fileURLToPath(
      new URL(`./example-format-${format}/${name}`, import.meta.url)
    );
  const old = byId(linesOf(readFileSync(at('export.jsonl'), 'utf8')));

  test(`the example of format ${format} is the one that was made then`, () => {
    const sum = (name: string) =>
      createHash('sha256')
        .update(readFileSync(at(name)))
        .digest('hex');
    assert.deepEqual([sum('mac.db'), sum('export.jsonl')], [planner, file]);
  });

  test(`a planner of format ${format} still opens, with every word in it`, (t) => {
    const path = join(temporary(t), 'mac.db');
    copyFileSync(at('mac.db'), path);
    const db = openDatabase(path, key);
    t.after(() => db.close());
    const found = examine(db, PLACE);
    assert.ok(found.state === 'good');
    assert.equal(found.entries, entries);
    const now = byId(linesOf(exportText(db, new Date(Date.UTC(2026, 11, 25)))));
    assert.deepEqual([...now.keys()].sort(), [...old.keys()].sort());
    // A later app may write more fields, but none of these is lost or changed.
    for (const [id, entry] of old)
      assert.partialDeepStrictEqual(now.get(id), entry, id);
  });

  test(`an export of format ${format} still comes back whole, and only once`, async (t) => {
    const { store } = await (await aMac(t)).begin();
    const choices = { broughtBack: true, copies: true };
    const bring = () =>
      importFile(store, readExport(at('export.jsonl')), choices, () => {});
    const first = bring();
    // Of each kind of its app one was in the trash.
    const gone = (entries - 2) / 2;
    assert.deepEqual(first, {
      ...{ added: entries, trash: gone, here: 0, copied: 0 },
      ...{ broughtBack: 0, moved: 0, inTrash: 0 },
    });
    const now = byId(linesOf(exportText(store.db, new Date())));
    for (const [id, entry] of old) {
      if (id.startsWith('list ')) continue;
      const kept = Object.entries(entry).filter(
        ([name]) => !ANEW.includes(name)
      );
      assert.partialDeepStrictEqual(now.get(id), Object.fromEntries(kept), id);
      const inTrash = (one?: Record<string, unknown>) =>
        one?.deleted_at !== null;
      assert.equal(inTrash(now.get(id)), inTrash(entry), id);
    }
    const again = bring();
    assert.deepEqual([again.added, again.copied], [0, 0]);
  });
}
