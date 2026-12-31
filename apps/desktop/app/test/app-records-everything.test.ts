import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { recordParts } from '../src/main/app-records/everything.ts';
import { deleteEverything, linesOf } from '../src/main/this-mac/everything.ts';
import { add, start, thing } from './app-records-help.ts';

const yes = () => true;
const file = add('file', { name: 'A photo', key: 'k' });
type Mac = ReturnType<typeof start>;
const saveFile = ({ records }: Mac, may = yes) =>
  records.save('drive', crypto.randomUUID(), [file], 'main', may);

test('each app of the store is counted and deleted on its own', async (t) => {
  const mac = start(t);
  await mac.save(thing('Box'), thing('Shelf'));
  await saveFile(mac);
  const parts = recordParts(mac.records);
  const lines = await linesOf(parts);
  assert.deepEqual(lines, [
    { id: 'inventory', count: { is: 'known', entries: 2, trash: 0 } },
    { id: 'drive', count: { is: 'known', entries: 1, trash: 0 } },
  ]);
  const outcome = await deleteEverything(parts, lines, yes);
  assert.ok(outcome.is === 'done');
  assert.deepEqual(outcome.gone, ['inventory', 'drive']);
  assert.deepEqual([outcome.left, outcome.kept], [[], []]);
  for (const app of ['inventory', 'drive'])
    assert.equal(existsSync(join(mac.root, app)), false);
  assert.deepEqual(await linesOf(recordParts(mac.again().records)), []);
});

/** A file is on its way in while all of it is deleted. */
async function whileDropping(mac: Mac, ends: { drive?: () => void }) {
  const drop = { runs: true };
  await saveFile(mac);
  const parts = recordParts(mac.records, {
    drive: () => {
      drop.runs = false;
      ends.drive?.();
    },
  });
  const lines = await linesOf(parts);
  const deleted = deleteEverything(parts, lines, yes);
  const saved = mac.records
    .filesFolder('drive', () => drop.runs)
    .then(async () => {
      // The next one of several files waits for the deletion.
      while (existsSync(join(mac.root, 'drive')) && drop.runs)
        await new Promise((done) => setImmediate(done));
      await saveFile(mac, () => drop.runs);
      return 'saved';
    })
    .catch(() => 'refused');
  return { outcome: await deleted, saved: await saved };
}

test('nothing that is on its way in begins a new store', async (t) => {
  const mac = start(t);
  let ended = 0;
  const { outcome, saved } = await whileDropping(mac, {
    drive: () => void ended++,
  });
  assert.ok(outcome.is === 'done');
  assert.deepEqual([outcome.gone, ended, saved], [['drive'], 1, 'refused']);
  assert.equal(existsSync(join(mac.root, 'drive')), false);
});

test('locked in between: nothing is deleted, and nothing is ended', async (t) => {
  const mac = start(t);
  await saveFile(mac);
  let ended = 0;
  const parts = recordParts(mac.records, { drive: () => void ended++ });
  const drive = parts.find(({ id }) => id === 'drive');
  await assert.rejects(async () => drive?.deleteAll(() => false));
  assert.equal(ended, 0);
  assert.deepEqual(await drive?.count(), {
    ...{ is: 'known', entries: 1, trash: 0 },
  });
});
