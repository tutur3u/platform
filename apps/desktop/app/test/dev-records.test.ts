import assert from 'node:assert/strict';
import {
  linkSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { AppRecords } from '../src/main/app-records/records.ts';
import { RECORDS } from '../src/main/app-records/tables.ts';
import type { RecordApp } from '../src/shared/app-records/changes.ts';
import { add, FILES, THINGS, thing } from './app-records-help.ts';
import { aDev, keychainUses } from './dev-help.ts';
import { snapshot } from './this-mac-help.ts';

const { plannerRules } = await import('../src/main/dev/planner.ts');

/** The records with the rules of Dev, wired as in `start.ts`. */
function start(t: TestContext, folder: string) {
  const rules = plannerRules({
    refused: async () => null,
    keychain: {
      encryptStringAsync: () => assert.fail('the Keychain'),
      decryptStringAsync: () => assert.fail('the Keychain'),
    },
  });
  const root = join(folder, 'This Mac Records');
  const records = new AppRecords({
    places: (app) => rules.places(join(root, app), RECORDS),
    keychain: rules.keychain,
    refused: rules.refused,
    now: () => new Date(2026, 11, 30, 9),
    where: () => ({ is: 'mac' }),
    copyFailed: (error) => assert.fail(String(error)),
    parts: [THINGS, FILES],
  });
  t.after(() => records.close());
  const isOpen = async (app: RecordApp) =>
    (await records.state(app)).is === 'ready';
  return { rules, root, records, isOpen };
}

test('a link in the records of one app closes that app alone', async (t) => {
  const { appData, folder } = aDev(t);
  const first = start(t, folder);
  const { root, records } = first;
  const id = () => crypto.randomUUID();
  await records.save('inventory', id(), [thing('Rice')]);
  const file = add('file', { name: 'Plan', key: 'k' });
  await records.save('drive', id(), [file], 'main');
  records.close();
  const planner = join(folder, 'This Mac');
  mkdirSync(planner);

  const outside = join(appData, 'Tuturuuu Canary');
  mkdirSync(outside);
  writeFileSync(join(outside, 'file'), 'not Dev');
  const before = snapshot(outside);
  const [place = ''] = readdirSync(join(root, 'drive', 'places'));
  const inPlace = join(root, 'drive', 'places', place);
  const ways: [string, (path: string) => void][] = [
    ['a link', (path) => symlinkSync(outside, path)],
    ['a second name', (path) => linkSync(join(outside, 'file'), path)],
  ];
  for (const [what, make] of ways)
    for (const path of [
      join(root, 'drive', 'other'),
      join(inPlace, 'other'),
      join(inPlace, 'files'),
      join(root, 'drive.deleting'),
      join(root, 'DRIVE.deleting'),
    ]) {
      const { rules, isOpen, records: now } = start(t, folder);
      assert.equal(await isOpen('drive'), true, path);
      make(path);
      // Also what was open already.
      await assert.rejects(now.read('drive', 'names', {}), `${what}: ${path}`);
      assert.equal(await start(t, folder).isOpen('drive'), false, path);
      // The planner, Habits, the boards and the other apps don't notice.
      assert.equal(await rules.refused(), null, path);
      assert.equal(rules.places(planner).which().state, 'first');
      assert.equal(await isOpen('inventory'), true, path);
      assert.deepEqual(await now.read('inventory', 'things', {}), ['Rice']);
      now.close();
      rmSync(path);
    }

  // The folder of all of them, under a name that the disk takes for it.
  const aside = join(folder, 'aside');
  renameSync(root, aside);
  symlinkSync(aside, root);
  const { rules, isOpen } = start(t, folder);
  assert.equal(await isOpen('inventory'), false);
  assert.equal(await isOpen('drive'), false);
  assert.equal(await rules.refused(), null);
  assert.deepEqual(snapshot(outside), before);
  assert.deepEqual(keychainUses, []);
});

test('what an app keeps in its own files is left to that app', async (t) => {
  const { folder } = aDev(t);
  const { records, isOpen } = start(t, folder);
  const files = (await records.filesFolder('drive', () => true)) ?? '';
  writeFileSync(join(files, 'one'), 'x');
  linkSync(join(files, 'one'), join(files, 'two'));
  const file = add('file', { name: 'Plan', key: 'k' });
  await records.save('drive', crypto.randomUUID(), [file], 'main');
  assert.equal(await isOpen('drive'), true);
});
