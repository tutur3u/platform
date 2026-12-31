import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readdirSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { copyQuestion, noCopy } from '../src/main/app-records/back-text.ts';
import { recordsTable } from '../src/main/app-records/calls.ts';
import type { Earlier } from '../src/main/this-mac/place.ts';
import { type Started, start, thing } from './app-records-help.ts';
import { snapshot } from './this-mac-help.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { chooseCopy } = await import('../src/main/app-records/back.ts');
const { dialog } = await import('./fake-electron.ts');

const page = {} as Parameters<ReturnType<typeof recordsTable>['run']>[3];
const done = { ok: true, value: true };
const nothing = { ok: true, value: false };

/** Rice, then Tea a day later, then Bread, and then the file breaks. */
async function broken(t: test.TestContext) {
  const mac = start(t);
  await mac.save(thing('Rice'));
  for (const name of ['Tea', 'Bread']) {
    mac.nextDay();
    await mac.save(thing(name));
  }
  mac.records.close();
  const places = join(mac.root, 'inventory', 'places');
  const folder = join(places, readdirSync(places)[0] ?? '');
  writeFileSync(join(folder, 'mac.db'), 'broken'.repeat(2_000));
  const next = mac.again();
  return { ...next, folder };
}
function pageOf(
  mac: Pick<Started, 'records'>,
  pick: (all: readonly Earlier[]) => Earlier | undefined
) {
  const offered: number[][] = [];
  const table = recordsTable(
    mac.records,
    async () => false,
    async (_app, all) => {
      offered.push(all.map(({ entries }) => entries));
      return pick(all) ?? null;
    },
    async () => false,
    () => true
  );
  const goBack = (value: unknown = {}, isCurrent = () => true) =>
    table.run('inventory.goBack', value, isCurrent, page);
  return { goBack, offered };
}

test('out of a broken file, the person chooses a copy', async (t) => {
  const mac = await broken(t);
  assert.deepEqual(await mac.records.state('inventory'), { is: 'damaged' });
  const before = snapshot(mac.root);
  const no = pageOf(mac, () => undefined);
  assert.deepEqual(await no.goBack(), nothing);
  assert.deepEqual(no.offered, [[2, 1]]);
  // A page can't name a copy, and none is used once the app is locked.
  const refused = { ok: false, why: 'not-allowed' };
  assert.deepEqual(await no.goBack({ number: 1 }), refused);
  assert.equal(no.offered.length, 1);
  const older = pageOf(mac, ([, second]) => second);
  const locked = await older.goBack({}, () => false);
  assert.deepEqual(locked, { ok: false, why: 'failed' });
  assert.deepEqual(snapshot(mac.root), before);

  assert.deepEqual(await older.goBack(), done);
  assert.deepEqual(await mac.things(), ['Rice']);
  assert.deepEqual(await mac.records.state('inventory'), { is: 'ready' });
  // The broken file is still there, aside.
  assert.equal(readdirSync(join(mac.folder, 'aside')).length, 1);
  await mac.save(thing('Milk'));
  assert.deepEqual(await mac.things(), ['Milk', 'Rice']);
});

test('a file that opens stays, and nobody is asked', async (t) => {
  const mac = start(t);
  const { goBack, offered } = pageOf(mac, ([first]) => first);
  assert.deepEqual(await goBack(), nothing);
  await mac.save(thing('Rice'));
  mac.nextDay();
  await mac.save(thing('Tea'));
  assert.deepEqual(await goBack(), nothing);
  mac.chain.refuse();
  const shut = pageOf(mac.again(), ([first]) => first);
  assert.deepEqual(await shut.goBack(), nothing);
  assert.deepEqual([offered, shut.offered], [[], []]);
});

const copies = [3, 2, 1].map((number): Earlier => ({
  ...{ number, from: 'copy', format: 1, entries: number * 1_000 },
  changed: new Date(2026, 11, 26 + number, 9).getTime(),
}));

test('the app offers one copy after the other', async (t) => {
  const { showMessageBox } = dialog;
  t.after(() => {
    dialog.showMessageBox = showMessageBox;
  });
  const window = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
  }) as unknown as Electron.BaseWindow;
  const press = async (all: readonly Earlier[], ...buttons: number[]) => {
    const texts: string[] = [];
    dialog.showMessageBox = (async (
      _window: unknown,
      { message = '', detail = '' }
    ) => {
      texts.push(`${message} ${detail}`);
      return { response: buttons.shift() ?? 0, checkboxChecked: false };
    }) as unknown as typeof showMessageBox;
    const copy = await chooseCopy(window, 'inventory', all);
    return { copy: copy?.number ?? null, texts };
  };
  assert.equal((await press(copies, 1)).copy, 3);
  const second = await press(copies, 2, 1);
  assert.equal(second.copy, 2);
  assert.equal(second.texts.length, 2);
  assert.match(second.texts[1] ?? '', /Copy 2 of 3\..*Entries: 2,000\./);
  assert.equal((await press(copies, 2, 0)).copy, null);
  const none = await press([], 0);
  assert.equal(none.copy, null);
  assert.match(none.texts.join(), /no earlier copy of Inventory/);
  assert.equal(await chooseCopy(null, 'inventory', copies), null);
});

test('the question says what is in a copy, in both languages', () => {
  const [newest] = copies;
  assert.ok(newest);
  for (const [language, cancel, older, date] of [
    ['en', 'Cancel', 'Older copy', /December 29, 2026/],
    ['vi', 'Hủy', 'Bản cũ hơn', /29 tháng 12/],
  ] as const) {
    const box = copyQuestion('finance', newest, [0, 2], language);
    assert.match(box.detail, date);
    assert.equal(box.buttons[box.defaultId], cancel);
    assert.equal(box.defaultId, box.cancelId);
    assert.equal(box.buttons.at(2), older);
    const last = copyQuestion('finance', newest, [1, 2], language);
    assert.equal(last.buttons.length, 2);
    const only = copyQuestion('finance', newest, [0, 1], language);
    assert.doesNotMatch(only.detail, /Copy 1|Bản sao 1/);
    assert.equal(noCopy('finance', language).buttons.length, 1);
  }
});
