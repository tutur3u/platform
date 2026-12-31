import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { readExport } from '../src/main/this-mac/import.ts';
import { MOST, StoreFull } from '../src/main/this-mac/store.ts';
import { own as ownSession, seen, started } from './fake-electron.ts';
import {
  aMac,
  contact,
  event,
  type Opened,
  snapshot,
  task,
  temporary,
} from './this-mac-help.ts';
import { openWindow, refusal, tick } from './window-help.ts';

/** A signed-out window whose planner has a few entries, and its messages. */
async function atDesk(t: test.TestContext, mac?: Opened) {
  const opened = await openWindow(t, null, undefined, null, mac);
  const { app, own, thisMac } = opened;
  await tick();
  /** What the message page would show; '' while the screens are in front. */
  const shown = async () => {
    const message = own().find(({ url }) => url.endsWith('/message'));
    if (!message?.visible) return '';
    const url = 'tuturuuu-app://this-mac/message';
    return (await ownSession.protocol.answer?.({ url }))?.text() ?? '';
  };
  const title = async () => /<h1>(.*?)<\/h1>/.exec(await shown())?.[1] ?? '';
  const buttons = async () =>
    [...(await shown()).matchAll(/data-do="(.*?)"/g)].map(([, name]) => name);
  const press = async (button: string, on: string[] = []) => {
    const page = own().find(({ url }) => url.endsWith('/message'));
    page?.ipc.emit('this-mac:do', { senderFrame: page.mainFrame }, button, on);
    for (let turn = 0; turn < 20; turn++) await tick();
  };
  const add = async (name: string) => {
    const store = await thisMac.storeToWrite();
    return store.add('task', task(store.lists()[0]?.id ?? '', name));
  };
  const names = () =>
    thisMac.store
      ?.all('task')
      .map(({ name }) => name)
      .sort();
  const boxes = () => seen.boxes.splice(0).map(({ message }) => message);
  return {
    ...opened,
    add,
    boxes,
    buttons,
    desk: app.desk(),
    names,
    press,
    shown,
    title,
  };
}

test('an export says what it holds; another format says what it is not', async (t) => {
  const folder = temporary(t);
  const { add, boxes, desk, thisMac } = await atDesk(t);
  seen.file = join(folder, 'copy.jsonl');
  await desk.exportCopy();
  assert.deepEqual(boxes(), ['There is nothing to export yet']);
  await add('Rice');
  const store = await thisMac.storeToWrite();
  store.add('event', event('Dentist'));
  seen.file = null;
  await desk.exportCopy();
  assert.deepEqual(boxes(), []);
  assert.equal(thisMac.setting('exported_at'), null);

  for (const [kind, found] of [
    ['ics', /SUMMARY:Dentist/],
    ['csv', /Rice/],
  ] as const) {
    seen.file = join(folder, `copy.${kind}`);
    await desk.exportCopy(kind);
    assert.match(seen.boxes[0]?.detail ?? '', /cannot import it again/);
    assert.equal(seen.boxes[0]?.message, 'Exported');
    boxes();
    assert.match(readFileSync(seen.file, 'utf8'), found);
    // Only a full copy ends the reminder.
    assert.equal(thisMac.setting('exported_at'), null);
  }
  store.add('contact', contact('Lan'));
  seen.file = join(folder, 'copy.vcf');
  await desk.exportCopy('vcf');
  assert.match(seen.boxes[0]?.detail ?? '', /Anyone who opens it can read/);
  boxes();
  assert.match(readFileSync(seen.file, 'utf8'), /FN:Lan/);
  assert.equal(thisMac.setting('exported_at'), null);
  seen.file = join(folder, 'copy.jsonl');
  await desk.exportCopy();
  assert.match(seen.boxes[0]?.detail ?? '', /everything in this planner/);
  assert.equal(seen.boxes[0]?.message, 'Exported and checked');
  assert.ok(Number(thisMac.setting('exported_at')) > 0);

  // Whole, but nobody should find out only later that it doesn't fit.
  boxes();
  thisMac.setSetting('exported_at', 1);
  const { entries } = MOST;
  t.after(() => Object.assign(MOST, { entries }));
  // Rice, the event and Lan. Lists don't count.
  MOST.entries = 2;
  await desk.exportCopy();
  MOST.entries = entries;
  assert.match(seen.boxes[0]?.detail ?? '', /too large to import/);
  // It was not read to its end, so nothing says that it was checked.
  assert.equal(seen.boxes[0]?.message, 'Exported');
  // It can't come back, so it doesn't end the reminder.
  assert.equal(Number(thisMac.setting('exported_at')), 1);
  assert.match(readFileSync(seen.file, 'utf8'), /Rice/);

  // A place that can't be written says so and leaves no half file.
  boxes();
  seen.file = join(folder, 'missing', 'copy.jsonl');
  await desk.exportCopy();
  assert.match(seen.boxes[0]?.detail ?? '', /Choose another place/);
  assert.deepEqual(boxes(), ['The copy was not saved']);
  assert.deepEqual(readdirSync(folder).sort(), [
    'copy.csv',
    'copy.ics',
    'copy.jsonl',
    'copy.vcf',
  ]);
});

test('a planner that is still opening is never called empty', async (t) => {
  const mac = await aMac(t);
  const { store } = await mac.begin();
  const list = store.lists()[0]?.id ?? '';
  const { id } = store.add('task', task(list, 'Rice'));
  store.add('task', task(list, 'Salt'));
  store.remove('task', id);
  store.db.close();

  let look = () => {};
  refusal.looked = new Promise((resolve) => {
    look = resolve;
  });
  t.after(() => {
    look();
    refusal.looked = Promise.resolve();
  });
  const { boxes, desk, thisMac } = await atDesk(t, mac);
  seen.file = join(temporary(t), 'copy.jsonl');
  seen.button = 1;
  const asked = [desk.exportCopy(), desk.emptyTrash()];
  await tick();
  assert.deepEqual(boxes(), []);
  look();
  await Promise.all(asked);
  const calledEmpty = boxes().filter(
    (text) => text.includes('nothing') || text.endsWith('empty')
  );
  assert.deepEqual(calledEmpty, []);
  assert.match(readFileSync(seen.file, 'utf8'), /Salt/);
  assert.equal(thisMac.store?.trash().tasks.length, 0);
});

test('an import shows its counts first and follows the switches', async (t) => {
  const folder = temporary(t);
  const { add, boxes, desk, names, press, shown, thisMac, title } =
    await atDesk(t);
  const rice = await add('Rice');
  const salt = await add('Salt');
  seen.file = join(folder, 'copy <b>*.jsonl');
  await desk.exportCopy();
  boxes();
  thisMac.store?.change('task', rice.id, { name: 'Brown rice' });
  thisMac.store?.remove('task', salt.id);

  await desk.importCopy();
  await tick();
  assert.equal(await title(), 'Check before importing');
  assert.match(await shown(), /copy &lt;b&gt;\*\.jsonl/);
  assert.deepEqual(names(), ['Brown rice']);
  await press('cancel');
  assert.equal(await shown(), '');
  assert.deepEqual(names(), ['Brown rice']);

  await desk.importCopy();
  await tick();
  await press('import', []);
  assert.deepEqual(names(), ['Brown rice']);
  assert.equal(thisMac.store?.trash().tasks.length, 1);

  await desk.importCopy();
  await tick();
  await press('import', ['copies', 'back']);
  assert.deepEqual(names(), ['Brown rice', 'Rice', 'Salt']);
  assert.equal(thisMac.store?.trash().tasks.length, 0);
  assert.equal(await shown(), '');

  await desk.importCopy();
  await tick();
  assert.equal(await title(), 'Everything in this file is already here');
  await press('cancel');

  writeFileSync(seen.file, 'a letter');
  await desk.importCopy();
  assert.deepEqual(boxes(), ['Nothing was imported']);
  assert.equal(await shown(), '');
});

test('contacts of another program come in after a look at them', async (t) => {
  const { boxes, desk, press, shown, thisMac } = await atDesk(t);
  seen.file = join(temporary(t), 'People.VCF');
  const card = 'BEGIN:VCARD\nFN:Lan\nPHOTO:abc\nEND:VCARD\n';
  writeFileSync(seen.file, card);
  await desk.importCopy();
  await tick();
  assert.match(await shown(), /People\.VCF/);
  assert.match(await shown(), /One contact has a picture/);
  assert.equal(thisMac.store?.all('contact').length ?? 0, 0);
  await press('import', ['copies', 'back']);
  assert.deepEqual(
    thisMac.store?.all('contact').map(({ name }) => name),
    ['Lan']
  );
  writeFileSync(seen.file, card.replace('END', 'NOT'));
  await desk.importCopy();
  assert.deepEqual(boxes(), ['Nothing was imported']);
});

test('deleting everything needs two yeses', async (t) => {
  const { add, boxes, desk, mac, names, thisMac } = await atDesk(t);
  await add('Rice');
  const before = snapshot(mac.root);
  await desk.deleteAll();
  assert.equal(boxes().length, 1);
  assert.deepEqual(names(), ['Rice']);
  assert.deepEqual(Object.keys(snapshot(mac.root)), Object.keys(before));
  seen.button = 1;
  await desk.deleteAll();
  assert.equal(boxes().length, 2);
  await tick();
  assert.equal(thisMac.store, null);
  assert.equal(existsSync(join(mac.root, 'places')), false);
});

test('the trash is emptied after one yes', async (t) => {
  const { add, boxes, desk, thisMac } = await atDesk(t);
  const { id } = await add('Rice');
  thisMac.store?.remove('task', id);
  await desk.emptyTrash();
  assert.equal(thisMac.store?.trash().tasks.length, 1);
  seen.button = 1;
  await desk.emptyTrash();
  assert.equal(thisMac.store?.trash().tasks.length, 0);
  assert.equal(boxes().length, 2);
});

test('what cannot be saved is asked about before the menu goes on', async (t) => {
  const { add, boxes, desk, names, own, title } = await atDesk(t);
  await add('Rice');
  const [screens] = own();
  assert.ok(screens);
  screens.unsaved = true;
  await desk.exportCopy();
  await desk.emptyTrash();
  // Nobody leaves here, so it does not ask about leaving.
  const asked = 'Go on without the unsaved changes?';
  assert.deepEqual(boxes(), [asked, asked]);
  // Another planner would take away the page that holds it.
  await desk.goBack();
  await desk.openAnother();
  await desk.importCopy();
  await desk.deleteAll();
  const stays = 'Something is not saved yet';
  assert.deepEqual(boxes(), [stays, stays, stays, stays]);
  assert.deepEqual(names(), ['Rice']);
  assert.equal(await title(), '');
});

test('another planner and an earlier copy open from their lists', async (t) => {
  const { add, buttons, desk, mac, names, press, shown, thisMac, title } =
    await atDesk(t);
  await desk.goBack();
  await tick();
  assert.deepEqual(await buttons(), ['cancel']);
  await press('cancel');

  await add('Monday');
  await thisMac.startNew();
  await add('Second');
  mac.nextDay();
  await add('Tuesday');
  await desk.goBack();
  await tick();
  assert.equal(await title(), 'Go back to a copy');
  assert.deepEqual(await buttons(), ['copy:0', 'cancel']);
  // A number that is not in the list does nothing.
  await press('copy:7');
  assert.deepEqual(names(), ['Second', 'Tuesday']);
  await press('copy:0');
  assert.deepEqual(names(), ['Second']);

  await desk.openAnother();
  await tick();
  assert.match(await shown(), /aria-current="true"/);
  assert.deepEqual(await buttons(), ['open:0', 'cancel']);
  await press('open:0');
  assert.deepEqual(names(), ['Monday']);
  assert.equal(await shown(), '');
});

test('no entry stays open once another planner or copy is in use', async (t) => {
  const { add, desk, mac, own, press, thisMac } = await atDesk(t);
  await add('Monday');
  await thisMac.startNew();
  await add('Second');
  mac.nextDay();
  await add('Tuesday');
  const [screens] = own();
  assert.ok(screens);
  /** A page that loads again has nothing open and nothing to save. */
  const loads = () => screens.seenAtLoad.splice(0).length;
  loads();

  await desk.goBack();
  await tick();
  await press('cancel');
  assert.equal(loads(), 0);
  await desk.goBack();
  await tick();
  await press('copy:0');
  assert.equal(loads(), 1);
  await desk.openAnother();
  await tick();
  await press('open:0');
  assert.equal(loads(), 1);
  seen.button = 1;
  await desk.deleteAll();
  await tick();
  assert.equal(loads(), 1);
  // It is there again, and hears of the next change.
  screens.told.length = 0;
  desk.show('tasks');
  await tick();
  assert.ok(screens.told.includes('this-mac:change'));
});

test('each state of the disk has its page, and nothing changes by itself', async (t) => {
  const mac = await aMac(t);
  const { place, store } = await mac.begin();
  store.add('task', task(store.lists()[0]?.id ?? '', 'Rice'));
  store.db.close();
  const states: [string, () => void, string, string[]][] = [
    [
      'refused',
      () => mac.chain.refuse(),
      'Your data on this Mac is locked',
      ['restart'],
    ],
    [
      'foreign',
      () => {
        mac.chain.allow();
        mac.chain.replace();
      },
      'The key on this Mac does not fit',
      ['new', 'import', 'restart', 'old-key'],
    ],
  ];
  for (const [name, prepare, expected, offered] of states) {
    prepare();
    const before = snapshot(mac.root);
    const { buttons, title } = await atDesk(t, mac);
    assert.equal(await title(), expected, name);
    assert.deepEqual(await buttons(), offered, name);
    assert.deepEqual(snapshot(mac.root), before, name);
  }

  const { add, names, press, title } = await atDesk(t, mac);
  await press('old-key');
  assert.equal(await title(), 'Get the old key back');
  await press('files');
  assert.equal(seen.folder, mac.root);
  await press('cancel');
  assert.equal(await title(), 'The key on this Mac does not fit');
  await press('restart');
  // Its own start brings no argument, or the planner would stay closed.
  assert.deepEqual(started.again, []);
  await press('new');
  assert.equal(await title(), '');
  await add('Fresh start');
  assert.deepEqual(names(), ['Fresh start']);
  assert.ok(existsSync(place.folder));
});

test('an export that could not come back is never called checked', async (t) => {
  const { add, boxes, desk, thisMac } = await atDesk(t);
  await add('Rice');
  // Something the store should never hold, and no import accepts.
  thisMac.store?.db.exec("UPDATE tasks SET priority = 'odd'");
  const folder = temporary(t);
  seen.file = join(folder, 'copy.jsonl');
  writeFileSync(seen.file, 'an older copy');
  await desk.exportCopy();
  // Another place would not help, and the older copy is still there.
  assert.match(seen.boxes[0]?.detail ?? '', /could not read the new copy/);
  assert.deepEqual(boxes(), ['The copy was not saved']);
  assert.equal(readFileSync(seen.file, 'utf8'), 'an older copy');
  assert.deepEqual(readdirSync(folder), ['copy.jsonl']);
  assert.equal(thisMac.setting('exported_at'), null);
});

test('a start that macOS could not check in time offers a restart', async (t) => {
  refusal.why = 'slow';
  t.after(() => {
    refusal.why = null;
  });
  const { buttons, shown } = await atDesk(t);
  assert.match(await shown(), /took too long to confirm/);
  assert.deepEqual(await buttons(), ['restart']);
});

test('where the planner stays closed, the menu changes nothing', async (t) => {
  const mac = await aMac(t);
  const { store } = await mac.begin();
  store.db.close();
  const before = snapshot(mac.root);
  refusal.why = 'arguments';
  t.after(() => {
    refusal.why = null;
  });
  const { boxes, buttons, desk, title } = await atDesk(t, mac);
  assert.match(await title(), /stays closed/);
  assert.equal(await desk.healthy(), false);
  assert.deepEqual(await buttons(), ['restart']);
  seen.button = 1;
  seen.file = join(temporary(t), 'copy.jsonl');
  await desk.deleteAll();
  await desk.emptyTrash();
  await desk.importCopy();
  await desk.openAnother();
  await desk.goBack();
  await desk.exportCopy();
  // Neither may sound as if the planner were empty.
  const closed = 'Tuturuuu cannot open your planner now';
  assert.deepEqual(boxes(), [closed, closed]);
  assert.equal(existsSync(seen.file), false);
  assert.match(await title(), /stays closed/);
  assert.deepEqual(snapshot(mac.root), before);
});

/** A file from another Mac, and a planner here whose files are all damaged. */
async function aDamagedMac(t: test.TestContext) {
  const other = await atDesk(t);
  await other.add('From the file');
  const file = join(temporary(t), 'copy.jsonl');
  seen.file = file;
  await other.desk.exportCopy();
  other.boxes();
  const mac = await aMac(t);
  const { place, store } = await mac.begin();
  store.add('task', task(store.lists()[0]?.id ?? '', 'Rice'));
  store.db.close();
  truncateSync(join(place.folder, 'mac.db'), 100);
  const opened = await atDesk(t, mac);
  seen.file = file;
  return { mac, opened, place };
}

test('an import that fails leaves the page and the planner from before', async (t) => {
  const { mac, opened, place } = await aDamagedMac(t);
  const { boxes, buttons, desk, names, press, title } = opened;
  assert.equal(await title(), 'Your planner is damaged');
  assert.equal(await desk.healthy(), false);
  assert.deepEqual(await buttons(), ['new', 'import', 'time-machine']);
  await press('import');
  assert.equal(await title(), 'Check before importing');
  assert.match(await opened.shown(), />Import into a new planner</);
  mac.chain.refuse();
  // A double click does it once.
  await Promise.all([press('import'), press('import')]);
  assert.deepEqual(boxes(), ['Nothing was imported']);
  assert.equal(await title(), 'Your planner is damaged');
  // The next start finds the same, and no empty planner beside it.
  assert.deepEqual(
    mac.places.withData().map(({ id }) => id),
    [place.id]
  );
  const again = mac.places.which();
  assert.equal(again.state === 'use' && again.place.id, place.id);

  mac.chain.allow();
  await desk.importCopy();
  await tick();
  await press('import');
  assert.deepEqual(boxes(), []);
  assert.equal(await title(), '');
  assert.deepEqual(names(), ['From the file']);
  assert.equal(mac.places.withData().length, 2);
});

test('a planner that opens stays in use when an import beside it fails', async (t) => {
  const { boxes, mac, names, thisMac, add, desk, press } = await atDesk(t);
  await add('Rice');
  seen.file = join(temporary(t), 'copy.jsonl');
  await desk.exportCopy();
  boxes();
  const { store } = thisMac;
  const choices = { copies: true, broughtBack: true };
  const file = readExport(seen.file);
  mac.chain.refuse();
  await assert.rejects(thisMac.importNew(file, choices));
  mac.chain.allow();
  // Now the file of the new planner is begun before it fails.
  const { entries } = MOST;
  t.after(() => Object.assign(MOST, { entries }));
  MOST.entries = 0;
  await assert.rejects(thisMac.importNew(file, choices), StoreFull);
  MOST.entries = entries;
  assert.equal(mac.places.withData().length, 1);
  const files = Object.keys(snapshot(mac.root));
  assert.deepEqual(
    files.filter((name) => name.includes('partial')),
    []
  );
  assert.equal(thisMac.store, store);
  assert.deepEqual(names(), ['Rice']);
  await thisMac.importNew(file, choices);
  assert.notEqual(thisMac.store, store);
  assert.deepEqual(names(), ['Rice']);
  assert.equal(thisMac.others().length, 1);
  await desk.openAnother();
  await tick();
  await press('open:0');
  assert.deepEqual(names(), ['Rice']);
});

test('copies that cannot be seen are not called missing', async (t) => {
  const mac = await aMac(t);
  const { store } = await mac.begin();
  store.add('task', task(store.lists()[0]?.id ?? '', 'Rice'));
  store.db.close();
  mac.chain.refuse();
  const locked = await atDesk(t, mac);
  await locked.desk.goBack();
  await tick();
  assert.match(await locked.shown(), /They were not deleted/);
  mac.chain.allow();
  const { desk, press, shown } = await atDesk(t, mac);
  await desk.goBack();
  await tick();
  assert.match(await shown(), /found no copy that it can open/);
  await press('cancel');
  await desk.openAnother();
  await tick();
  assert.match(await shown(), /There is no other planner/);
});

test('the help for Time Machine stays open and can start the app again', async (t) => {
  const { mac, opened } = await aDamagedMac(t);
  const { buttons, press, shown } = opened;
  await press('time-machine');
  assert.match(await shown(), /Leave this page open/);
  assert.deepEqual(await buttons(), ['files', 'restart', 'cancel']);
  await press('files');
  assert.equal(seen.folder, mac.root);
  // Without the folder, the one around it opens, so the button does something.
  rmSync(mac.root, { recursive: true });
  await press('files');
  assert.equal(seen.folder, `inside ${join(mac.root, '..')}`);
  started.again = null;
  await press('restart');
  assert.deepEqual(started.again, []);
});

test('a deletion that stops halfway says so and goes on later', async (t) => {
  const { add, boxes, desk, mac, title } = await atDesk(t);
  await add('Rice');
  const places = join(mac.root, 'places');
  chmodSync(places, 0o500);
  t.after(() => {
    for (const root of [mac.root, `${mac.root}.deleting`])
      if (existsSync(join(root, 'places')))
        chmodSync(join(root, 'places'), 0o700);
  });
  seen.button = 1;
  await desk.deleteAll();
  await tick();
  assert.deepEqual(boxes().slice(2), ['Not everything is deleted yet']);
  // The files that are left keep nobody from starting anew.
  assert.equal(await title(), '');
  assert.equal(existsSync(mac.root), false);
  await add('New');
  await desk.deleteAll();
  assert.deepEqual(boxes().slice(2), ['That did not work']);
  chmodSync(join(`${mac.root}.deleting`, 'places'), 0o700);
  await desk.deleteAll();
  assert.equal(existsSync(`${mac.root}.deleting`), false);
  assert.equal(existsSync(mac.root), false);
});

test('a deletion that fails leaves the planner as it was', async (t) => {
  const { add, boxes, desk, mac, names, own, thisMac, title } = await atDesk(t);
  await add('Rice');
  // What an earlier deletion left is in the way, and can't be removed.
  const left = join(`${mac.root}.deleting`, 'left');
  mkdirSync(left, { recursive: true });
  writeFileSync(join(left, 'file'), '');
  chmodSync(left, 0o500);
  const [screens] = own();
  assert.ok(screens);
  screens.seenAtLoad.length = 0;
  seen.button = 1;
  try {
    await desk.deleteAll();
  } finally {
    // Before any check: a locked folder can't be cleaned up afterwards.
    if (existsSync(left)) chmodSync(left, 0o700);
  }
  await thisMac.situation();
  await tick();
  assert.deepEqual(boxes().slice(2), ['That did not work']);
  assert.equal(await title(), '');
  // The page has loaded again, on the same planner, and can write into it.
  assert.equal(screens.seenAtLoad.length, 1);
  assert.deepEqual(names(), ['Rice']);
  await add('Salt');
  assert.deepEqual(names(), ['Rice', 'Salt']);

  await desk.deleteAll();
  await tick();
  assert.deepEqual(boxes().slice(2), []);
  assert.equal(existsSync(mac.root), false);
});

test('Restart leaves launch controls behind and preserves the current guard', async (t) => {
  const { app } = await import('./fake-electron.ts');
  refusal.why = 'arguments';
  const names = ['NODE_TEST_BLOCK', 'ELECTRON_TEST_BLOCK', 'DYLD_TEST_BLOCK'];
  const original = { ...process.env };
  t.after(() => {
    refusal.why = null;
    process.env = original;
  });
  const { press, shown } = await atDesk(t);
  assert.match(await shown(), /<header class="top"><h1>[^<]+<\/h1><\/header>/);
  for (const name of names) process.env[name] = 'fixture';
  let clean = false;
  t.mock.method(app, 'relaunch', ({ args }: { args: string[] }) => {
    assert.deepEqual(args, []);
    clean = names.every((name) => !(name in process.env));
  });
  await press('restart');
  assert.ok(clean);
  assert.ok(names.every((name) => process.env[name] === 'fixture'));
});
