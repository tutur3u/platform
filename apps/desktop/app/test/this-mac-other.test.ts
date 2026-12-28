import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import type { OwnCalls } from '../src/main/pages/own-calls.ts';
import {
  type FakeContents,
  ownOfSettings,
  seen,
  session,
} from './fake-electron.ts';
import { SideLists } from '../src/main/side/lists.ts';
import { contact, temporary } from './this-mac-help.ts';
import { openWindow, tick } from './window-help.ts';

// The apps' pages have a session of their own, beside the planner's page.
const { fromPartition } = session;
session.fromPartition = (name) =>
  name.endsWith('-pages') ? ownOfSettings : fromPartition(name);
const { createOwnPages } = await import('../src/main/pages/own-pages.ts');
const { createOwnCalls, storeTable } =
  await import('../src/main/pages/own-calls.ts');

const REFUSED = { ok: false, why: 'failed' };
const STAYS = 'Something is not saved yet';
const ASKS = 'Go on without the unsaved changes?';
const adds = (name: string) => ({ kind: 'contact', fields: contact(name) });
const ask = (page: FakeContents, channel: string, name: string, value = {}) =>
  page.ipc.handlers.get(channel)?.(
    { senderFrame: page.mainFrame },
    name,
    value
  );

/** Two planners, the second one open, and an app with something half-typed. */
async function twoPlanners(t: test.TestContext) {
  let calls: OwnCalls = async () => ({ ok: false, why: 'failed' });
  const pages = createOwnPages({
    side: new SideLists(),
    apps: ['contacts'],
    colour: '#ffffff',
    calls: (...asked) => calls(...asked),
    openLink() {},
    leaves: () => false,
    closes: async () => false,
    changed() {},
  });
  t.after(() => pages.close());
  const nobody = [undefined, null, undefined, null, undefined] as const;
  const opened = await openWindow(t, null, ...nobody, pages);
  const { app, mac, own, thisMac } = opened;
  calls = createOwnCalls([storeTable(thisMac)], () => true);
  (await thisMac.storeToWrite()).add('contact', contact('Lan'));
  await thisMac.startNew();
  const minh = (await thisMac.storeToWrite()).add('contact', contact('Minh'));
  const names = () =>
    thisMac.store
      ?.all('contact')
      .map(({ name }) => name)
      .sort();

  pages.go('/contacts/new');
  await pages.open();
  const form = seen.contents.at(-1) as FakeContents;
  const [screens] = own();
  assert.ok(screens);
  /** What the form holds, and whether the app takes it. */
  const typed = { name: 'Half typed', isGood: true };
  const send = form.send.bind(form);
  form.send = (channel, ...values) => {
    send(channel, ...values);
    if (channel !== 'pages:save') return;
    void (async () => {
      const { name, isGood } = typed;
      if (name && isGood) {
        typed.name = '';
        await ask(form, 'pages:own', 'add', adds(name));
      }
      const from = { senderFrame: form.mainFrame };
      form.ipc.emit('pages:saved', from, values[0], typed.name === '');
    })();
  };
  const press = async (button: string) => {
    const message = own().find(({ url }) => url.endsWith('/message'));
    assert.ok(message);
    const from = { senderFrame: message.mainFrame };
    message.ipc.emit('this-mac:do', from, button, []);
    for (let turn = 0; turn < 20; turn++) await tick();
  };
  const boxes = () => seen.boxes.splice(0).map(({ message }) => message);
  return {
    ...{ boxes, desk: app.desk(), form, mac, minh, names, pages, press },
    ...{ screens, thisMac, typed },
  };
}

test('what is typed in an app stays in the planner it was typed in', async (t) => {
  const { boxes, desk, form, minh, names, pages, press } = await twoPlanners(t);
  await desk.openAnother();
  await tick();
  await press('open:0');
  assert.deepEqual(names(), ['Lan']);
  assert.equal(form.destroyed, true);
  assert.equal(pages.state, 'closed');
  // It is gone, so nothing that it still says reaches this planner.
  assert.deepEqual(await ask(form, 'pages:own', 'add', adds('Late')), REFUSED);
  const change = { kind: 'contact', id: minh.id, fields: { name: 'Late' } };
  assert.deepEqual(await ask(form, 'pages:own', 'change', change), REFUSED);
  assert.deepEqual(names(), ['Lan']);

  await pages.open();
  assert.equal(pages.place, '/contacts');
  const next = seen.contents.at(-1) as FakeContents;
  const answer = await ask(next, 'pages:own', 'contacts');
  assert.match(JSON.stringify(answer), /"Lan"/);
  assert.doesNotMatch(JSON.stringify(answer), /Minh|Half typed/);
  await pages.close();
  await desk.openAnother();
  await tick();
  await press('open:0');
  assert.deepEqual(names(), ['Half typed', 'Minh']);
  assert.deepEqual(boxes(), []);
});

test('an app that cannot save keeps the planner as it is', async (t) => {
  const { boxes, desk, form, names, pages, press, screens, typed } =
    await twoPlanners(t);
  typed.isGood = false;
  await desk.openAnother();
  await desk.goBack();
  await desk.importCopy();
  seen.button = 1;
  await desk.deleteAll();
  assert.deepEqual(boxes(), [STAYS, STAYS, STAYS, STAYS]);
  // It can also happen while the list of planners is open.
  typed.isGood = true;
  await desk.openAnother();
  await tick();
  assert.deepEqual(boxes(), []);
  Object.assign(typed, { name: 'More', isGood: false });
  screens.seenAtLoad.length = 0;
  await press('open:0');
  assert.deepEqual(boxes(), [STAYS]);
  assert.deepEqual(names(), ['Half typed', 'Minh']);
  assert.equal(form.destroyed, false);
  assert.equal(pages.place, '/contacts/new');
  assert.equal(screens.seenAtLoad.length, 0);
});

test('what is typed is still there after a deletion that fails', async (t) => {
  const { boxes, desk, form, mac, names, thisMac } = await twoPlanners(t);
  // What an earlier deletion left is in the way, and can't be removed.
  const left = join(`${mac.root}.deleting`, 'left');
  mkdirSync(left, { recursive: true });
  writeFileSync(join(left, 'file'), '');
  chmodSync(left, 0o500);
  seen.button = 1;
  try {
    await desk.deleteAll();
  } finally {
    // Before any check: a locked folder can't be cleaned up afterwards.
    if (existsSync(left)) chmodSync(left, 0o700);
  }
  await thisMac.situation();
  assert.deepEqual(boxes().slice(2), ['That did not work']);
  assert.deepEqual(names(), ['Half typed', 'Minh']);
  assert.equal(thisMac.others().length, 1);
  assert.equal(form.destroyed, true);
});

test('an export has what is typed in an app, or asks first', async (t) => {
  const { boxes, desk, typed } = await twoPlanners(t);
  const file = join(temporary(t), 'copy.jsonl');
  seen.file = file;
  typed.isGood = false;
  await desk.exportCopy();
  assert.deepEqual(boxes(), [ASKS]);
  assert.equal(existsSync(file), false);
  seen.button = 1;
  await desk.exportCopy();
  assert.deepEqual(boxes(), [ASKS, 'Exported and checked']);
  assert.doesNotMatch(readFileSync(file, 'utf8'), /Half typed/);
  typed.isGood = true;
  await desk.exportCopy();
  assert.deepEqual(boxes(), ['Exported and checked']);
  assert.match(readFileSync(file, 'utf8'), /Half typed/);
});

test("the planner's page is asked again once the app has saved", async (t) => {
  const { boxes, desk, form, names, screens } = await twoPlanners(t);
  const send = form.send.bind(form);
  form.send = (channel, ...values) => {
    if (channel === 'pages:save') screens.unsaved = true;
    send(channel, ...values);
  };
  await desk.openAnother();
  assert.deepEqual(boxes(), [STAYS]);
  assert.deepEqual(names(), ['Half typed', 'Minh']);
  screens.unsaved = false;
});

test('going back to a copy leaves nothing open that is newer', async (t) => {
  const { desk, form, mac, minh, names, press, thisMac } = await twoPlanners(t);
  mac.nextDay();
  // The first change of a day makes the copy that this goes back to.
  (await thisMac.storeToWrite()).change('contact', minh.id, { name: 'Huy' });
  await desk.goBack();
  await tick();
  await press('copy:0');
  assert.deepEqual(names(), ['Minh']);
  // The entry has the same ID in the copy.
  const change = { kind: 'contact', id: minh.id, fields: { name: 'Late' } };
  assert.deepEqual(await ask(form, 'pages:own', 'change', change), REFUSED);
  assert.deepEqual(names(), ['Minh']);
});

test("the planner's own page writes nothing into the next planner", async (t) => {
  const { desk, names, press, screens, thisMac } = await twoPlanners(t);
  const openOther = thisMac.openOther.bind(thisMac);
  let late: unknown;
  let go = () => {};
  const held = new Promise<void>((resolve) => {
    go = resolve;
  });
  thisMac.openOther = async (id) => {
    // Sent by the page just before it goes.
    late = ask(screens, 'this-mac:call', 'add', adds('Late'));
    await held;
    return openOther(id);
  };
  await desk.openAnother();
  await tick();
  const pressed = press('open:0');
  for (let turn = 0; turn < 5; turn++) await tick();
  // The page that comes next gets no answer from the planner before.
  let answer = '';
  const asked = (async () => {
    const found = await ask(screens, 'this-mac:call', 'contacts');
    answer = JSON.stringify(found);
  })();
  await tick();
  assert.equal(answer, '');
  go();
  await Promise.all([pressed, asked]);
  assert.deepEqual(await late, REFUSED);
  assert.match(answer, /"Lan"/);
  assert.doesNotMatch(answer, /Minh/);
  assert.deepEqual(names(), ['Lan']);
});
