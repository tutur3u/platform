import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import type { Lumen } from '../src/main/lumen/lumen.ts';
import { FirstStart } from '../src/main/this-mac/first-start.ts';
import { own as ownSession } from './fake-electron.ts';
import { aMac, task, temporary } from './this-mac-help.ts';
import { openWindow, refusal, tick } from './window-help.ts';

const PAGE = 'tuturuuu-app://this-mac/message';

/** The start of the app with nothing in it, or with what `more` brings. */
async function firstOpen(
  t: test.TestContext,
  more: {
    person?: string | null;
    planner?: boolean;
    lumen?: boolean;
    begun?: boolean;
  } = {}
) {
  const { person = null, planner = true, lumen = true, begun = false } = more;
  const path = join(temporary(t), 'started');
  const mac = await aMac(t);
  if (begun) {
    const { store } = await mac.begin();
    store.add('task', task(store.lists()[0]?.id ?? '', 'Rice'));
    store.db.close();
  }
  let opened = 0;
  const fake = {
    view: null,
    state: 'closed',
    open: async () => {
      opened += 1;
    },
    mayClose: async () => true,
    setColour() {},
    focus() {},
  };
  const window = await openWindow(
    t,
    null,
    undefined,
    person,
    mac,
    lumen ? (fake as unknown as Lumen) : null,
    new FirstStart(path, planner)
  );
  const message = () => window.own().find(({ url }) => url === PAGE);
  /** The page of the app; '' while the screens are in front. */
  const shown = async () => {
    for (let turn = 0; turn < 20; turn++) await tick();
    if (!message()?.visible) return '';
    return (await ownSession.protocol.answer?.({ url: PAGE }))?.text() ?? '';
  };
  const click = (name: string) => {
    const page = message();
    page?.ipc.emit('this-mac:do', { senderFrame: page.mainFrame }, name, []);
  };
  const buttons = async () =>
    [...(await shown()).matchAll(/data-do="(.*?)"/g)].map(([, name]) => name);
  return { ...window, buttons, click, opened: () => opened, path, shown };
}

test('the first page asks how to start, and only once', async (t) => {
  const { app, buttons, click, path, press, shown, web } = await firstOpen(t);
  const page = await shown();
  assert.match(page, /<h1>Welcome to Tuturuuu<\/h1>/);
  assert.match(page, /Tasks and lists.*Your own calendar.*Research lab Lumen/);
  assert.deepEqual(await buttons(), ['sign-in', 'start']);
  // The bar still leads to Tasks, and Home still asks.
  press('tasks');
  assert.equal(await shown(), '');
  press('platform');
  assert.notEqual(await shown(), '');
  assert.equal(existsSync(path), false);

  click('start');
  assert.equal(await shown(), '');
  assert.equal(app.desk().screen, 'home');
  // Nothing was asked of the website, and the next start knows.
  assert.equal(web().length, 0);
  assert.equal(new FirstStart(path, true).isDone, true);
  press('platform');
  assert.equal(await shown(), '');
});

test('the first page leads to the sign-in', async (t) => {
  const { click, path, shown, web } = await firstOpen(t);
  await shown();
  assert.equal(web().length, 0);
  click('sign-in');
  await tick();
  assert.equal(web().length, 1);
  // Someone who turns back is asked again.
  assert.equal(existsSync(path), false);
});

test('nobody who has begun or is signed in sees the first page', async (t) => {
  const begun = await firstOpen(t, { begun: true });
  assert.equal(await begun.shown(), '');
  const signedIn = await firstOpen(t, { person: 'anna' });
  signedIn.press('mac');
  assert.equal(await signedIn.shown(), '');
});

test('without a planner, the page offers what works there', async (t) => {
  refusal.why = 'source';
  t.after(() => {
    refusal.why = null;
  });
  const { buttons, click, opened, press, shown } = await firstOpen(t, {
    planner: false,
  });
  assert.deepEqual(await buttons(), ['sign-in', 'lumen']);
  assert.doesNotMatch(await shown(), /this Mac|own calendar/i);
  assert.match(await shown(), /a cloud AI model, it receives the text/);
  press('tasks');
  assert.deepEqual(await buttons(), ['sign-in', 'lumen']);
  click('lumen');
  await tick();
  assert.equal(opened(), 1);

  const bare = await firstOpen(t, { planner: false, lumen: false });
  assert.deepEqual(await bare.buttons(), ['sign-in']);
  assert.match(await bare.shown(), /Sign in to start\./);
});

test('where the note cannot be kept, the app still goes on', (t) => {
  t.mock.method(console, 'warn', () => {});
  const start = new FirstStart(join(temporary(t), 'missing', 'started'), true);
  start.done();
  assert.equal(start.isDone, true);
});
