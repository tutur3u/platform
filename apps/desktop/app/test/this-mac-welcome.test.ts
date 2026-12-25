import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import type { Lumen } from '../src/main/lumen/lumen.ts';
import { FirstStart } from '../src/main/this-mac/first-start.ts';
import { own as ownSession, seen, signIn } from './fake-electron.ts';
import { aMac, task, temporary } from './this-mac-help.ts';
import { at, openWindow, refusal, tick } from './window-help.ts';

// Only from here on does Electron have its stand-in.
const { placesFor, SLIDE_MS, shareAfter } =
  await import('../src/main/bar-slide.ts');

const PAGE = 'tuturuuu-app://this-mac/message';

/** The start of the app with nothing in it, or with what `more` brings. */
async function firstOpen(
  t: test.TestContext,
  more: {
    person?: string | null;
    planner?: boolean;
    lumen?: boolean;
    begun?: boolean;
    link?: string | null;
    done?: boolean;
    usedLumen?: boolean;
  } = {}
) {
  const { person = null, planner = true, lumen = true, begun = false } = more;
  const folder = temporary(t);
  const path = join(folder, 'started');
  const lumenFolder = join(folder, 'Lumen');
  if (more.usedLumen) mkdirSync(lumenFolder);
  if (more.done) new FirstStart(path, planner).done();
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
    more.link ?? null,
    undefined,
    person,
    mac,
    lumen ? (fake as unknown as Lumen) : null,
    new FirstStart(path, planner, lumenFolder)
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
  /** Where the page is, and how wide. */
  const pageAt = () => {
    const desk = window.app.window.contentView.children.find(
      (view) => view.children.length > 0
    );
    if (!desk) return;
    const { width, x } = desk.getBounds();
    return [x, width];
  };
  const slid = () => new Promise((resolve) => setTimeout(resolve, 300));
  return {
    ...{ ...window, buttons, click, opened: () => opened, pageAt, path },
    ...{ shown, slid },
  };
}

test('the first page asks how to start, and only once', async (t) => {
  const { app, buttons, click, path, press, shown, web } = await firstOpen(t);
  const page = await shown();
  assert.match(page, /<h1>Welcome to Tuturuuu<\/h1><p>Choose how to start\.</);
  assert.match(page, /Tasks and lists.*Your own calendar.*Research lab Lumen/);
  assert.doesNotMatch(page, /<small>|not moved to your account|Export a copy/);
  assert.match(page, /come with a later update\..*Sign in \(comes later\)/);
  assert.deepEqual(await buttons(), ['sign-in', 'start']);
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

test('somebody who has used Lumen here is not asked again', async (t) => {
  const { app, barAt, path, shown, web } = await firstOpen(t, {
    usedLumen: true,
  });
  assert.equal(await shown(), '');
  assert.equal(app.desk().screen, 'home');
  assert.notEqual(barAt(), null);
  assert.equal(web().length, 0);
  // An older version left no note of it.
  assert.equal(existsSync(path), false);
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

test('there is no bar before the choice, and then it slides in', async (t) => {
  const { barAt, choices, click, pageAt, shown, slid } = await firstOpen(t);
  assert.match(await shown(), /Welcome/);
  assert.equal(barAt(), null);
  assert.deepEqual(pageAt(), [0, 1280]);
  assert.deepEqual(choices, [true]);

  click('start');
  const [first, wide] = [barAt() ?? 0, pageAt()?.[1]];
  assert.ok(first > -72 && first < 0, `${first}`);
  // It has its last width at once, so nothing in it changes its place.
  assert.equal(wide, 1208);
  await tick();
  await slid();
  assert.equal(barAt(), 0);
  assert.deepEqual(pageAt(), [72, 1208]);
  assert.deepEqual(choices, [true, false]);
  assert.equal(await shown(), '');
});

test('with less motion, the bar is just there', async (t) => {
  seen.lessMotion = true;
  t.after(() => {
    seen.lessMotion = false;
  });
  const { barAt, click, pageAt, shown } = await firstOpen(t);
  await shown();
  click('start');
  assert.equal(barAt(), 0);
  assert.deepEqual(pageAt(), [72, 1208]);
});

test('whoever turns back from the sign-in finds the first page', async (t) => {
  const { app, barAt, choices, click, front, pageAt, press, shown, slid, web } =
    await firstOpen(t);
  await shown();
  for (const back of [() => app.back(), () => press('tasks')]) {
    click('sign-in');
    await slid();
    await web()[0]?.draw();
    await tick();
    assert.equal(front(), web()[0]);
    assert.equal(barAt(), 0);
    back();
    assert.match(await shown(), /Welcome/);
    assert.equal(front(), 'this mac');
    assert.equal(barAt(), null);
    assert.deepEqual(pageAt(), [0, 1280]);
  }
  assert.equal(web().length, 1);
  assert.deepEqual(choices, [true, false, true, false, true]);
});

test('after the choice, every start has the bar at once', async (t) => {
  for (const more of [{ done: true }, { begun: true }, { person: 'anna' }]) {
    const next = await firstOpen(t, more);
    assert.equal(next.barAt(), 0, JSON.stringify(more));
    assert.equal(await next.shown(), '');
    assert.equal(next.barAt(), 0);
    assert.equal(next.choices.at(-1), false);
    // The start after this one knows it before it has looked at anything.
    assert.equal(new FirstStart(next.path, true).isDone, true);
  }
});

test('nothing leads past the first page', async (t) => {
  const { app, barAt, buttons, click, front, opened, press, shown, web } =
    await firstOpen(t);
  for (const name of ['tasks', 'calendar', 'chat', 'apps', 'lumen', 'mac']) {
    press(name);
    assert.deepEqual(await buttons(), ['sign-in', 'start'], name);
    assert.equal(barAt(), null, name);
  }
  app.back();
  app.forward();
  app.open(at('/drive/w1/file'));
  assert.match(await shown(), /Welcome/);
  assert.equal(barAt(), null);
  assert.equal(opened(), 0);
  assert.equal(web().length, 0);
  // The link is not lost: it opens with the sign-in that the person chooses.
  click('sign-in');
  await tick();
  assert.equal(web()[0]?.url, at('/drive/w1/file'));
  await web()[0]?.draw();
  await tick();
  // Lumen in the bar beside the sign-in, or a link to it, is no way either.
  press('lumen');
  assert.match(await shown(), /Welcome/);
  assert.equal(front(), 'this mac');
  assert.equal(opened(), 0);
});

test('a link that opened the app waits for the choice, too', async (t) => {
  const link = at('/drive/w1/file');
  const { barAt, click, shown, web } = await firstOpen(t, { link });
  assert.match(await shown(), /Welcome/);
  assert.equal(barAt(), null);
  click('sign-in');
  await tick();
  assert.equal(web()[0]?.url, link);
});

test('signing in is a choice, and signing out does not undo it', async (t) => {
  const { barAt, click, path, shown, web } = await firstOpen(t);
  await shown();
  click('sign-in');
  await tick();
  await web()[0]?.draw();
  await signIn('anna');
  await tick();
  assert.equal(existsSync(path), true);
  await signIn(null);
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.equal(await shown(), '');
  assert.equal(barAt(), 0);
});

test('somebody with something here reads that it stays here', async (t) => {
  const { app, buttons, click, press, shown, web } = await firstOpen(t, {
    begun: true,
  });
  await shown();
  press('user');
  const page = await shown();
  assert.match(page, /stays on this Mac after you sign in/);
  assert.match(page, /Continue to sign-in/);
  assert.deepEqual(await buttons(), ['sign-in', 'cancel']);
  assert.equal(web().length, 0);
  click('cancel');
  assert.equal(await shown(), '');
  press('user');
  await shown();
  click('sign-in');
  await tick();
  assert.equal(web().length, 1);
  await web()[0]?.draw();
  await tick();
  // The page that has begun waits as it was left, so nothing is asked again.
  app.desk();
  press('platform');
  assert.equal(await shown(), '');
  press('user');
  assert.equal(await shown(), '');
  assert.equal(web().length, 1);
});

test('the page moves with the bar, from the middle of the window', () => {
  const size = { width: 1280, height: 800 };
  assert.deepEqual(placesFor(size, 0).page, {
    ...{ x: 0, y: 0 },
    ...size,
  });
  assert.equal(placesFor(size, 0).bar.x, -72);
  const middle = ({ page }: ReturnType<typeof placesFor>) =>
    page.x + page.width / 2;
  assert.equal(middle(placesFor(size, 1e-9)), 640);
  assert.equal(middle(placesFor(size, 1)), 72 + 1208 / 2);
  assert.equal(placesFor(size, 1).bar.x, 0);
  assert.ok(SLIDE_MS >= 200 && SLIDE_MS <= 250);
  const shares = [0, 50, 100, 150, SLIDE_MS, 1_000].map(shareAfter);
  assert.deepEqual([shares[0], ...shares.slice(-2)], [0, 1, 1]);
  assert.deepEqual(
    shares,
    shares.toSorted((a, b) => a - b)
  );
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
  const { barAt, buttons, click, opened, press, shown } = await firstOpen(t, {
    planner: false,
  });
  assert.deepEqual(await buttons(), ['sign-in', 'lumen']);
  assert.doesNotMatch(await shown(), /this Mac|own calendar/i);
  assert.match(await shown(), /A cloud AI model receives the text it reads/);
  press('tasks');
  assert.deepEqual(await buttons(), ['sign-in', 'lumen']);
  assert.equal(barAt(), null);
  click('lumen');
  await tick();
  assert.equal(opened(), 1);
  assert.notEqual(barAt(), null);
  // There is no other page here, so it stays, now beside the bar.
  press('platform');
  assert.deepEqual(await buttons(), ['sign-in', 'lumen']);
  assert.notEqual(barAt(), null);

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
