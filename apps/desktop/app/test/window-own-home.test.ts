import assert from 'node:assert/strict';
import test from 'node:test';
import { withBoth } from './covers-help.ts';
import { signIn } from './fake-electron.ts';
import { at, launch, sidebar, tick } from './window-help.ts';

const TEAM = '11111111-1111-4111-8111-111111111111';
const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The window with the app's own Home, whose switch in Labs is on or off. */
async function withHome(t: test.TestContext, isOn = true) {
  const now = { isOn };
  const told: [string | null, boolean][] = [];
  sidebar.home = {
    isOn: () => now.isOn,
    at: (word, isSeen) => told.push([word, isSeen]),
  };
  t.after(() => {
    sidebar.home = undefined;
  });
  const opened = await withBoth(t);
  return { ...opened, now, last: () => told.at(-1) };
}

test('the item Home opens the own Home, marked as Home and as online', async (t) => {
  const { last, marked, page, pages, press, top, web } = await withHome(t);
  press('platform');
  await tick();
  assert.deepEqual(pages.places.at(-1), '/home');
  assert.equal(top(), pages.view);
  const { active, here, saves } = marked();
  assert.deepEqual([active, here, saves], ['platform', false, null]);
  assert.deepEqual(last(), ['personal', true]);
  // Today's Home stays behind it, as it was.
  assert.equal(page(0).url, at('/personal'));
  assert.equal(web().length, 1);
});

test('with the switch off, Home is the one of the website', async (t) => {
  const { app, front, now, page, pages, press, top } = await withHome(t, false);
  press('platform');
  await tick();
  assert.deepEqual(pages.places, []);
  assert.equal(front(), page(0));
  now.isOn = true;
  press('platform');
  await tick();
  assert.equal(top(), pages.view);
  // Turned off in Settings while it is in front.
  now.isOn = false;
  app.drawBar();
  await tick();
  page(0).ipc.emit('page:shown');
  assert.equal(front(), page(0));
});

test('the own Home leads to the website, exactly or as it was left', async (t) => {
  const { app, front, marked, page, press } = await withHome(t);
  press('platform');
  await tick();
  app.openAt(launch('/personal'), false);
  await tick();
  page(0).ipc.emit('page:shown');
  assert.equal(front(), page(0));
  assert.equal(page(0).url, at('/personal'));
  assert.equal(marked().active, 'platform');
  press('platform');
  await tick();
  const event = at('/calendar/personal?eventId=1&date=2026-12-26');
  app.openAt(event, true);
  await tick();
  await page(1).draw();
  assert.equal(page(1).url, event);
  assert.equal(marked().active, 'calendar');
});

test('another workspace keeps the own Home, which hears of it', async (t) => {
  const { app, last, page, press, top, pages } = await withHome(t);
  press('platform');
  await tick();
  page(0).url = at(`/${TEAM}`);
  page(0).emit('did-navigate', {}, page(0).url);
  await tick();
  assert.equal(top(), pages.view);
  assert.deepEqual(last(), [TEAM, true]);
  app.openApp('apps');
  await tick();
  assert.deepEqual(last(), [TEAM, false]);
});

test('This Mac has its own Home, and a sign-out leaves this one', async (t) => {
  const { front, pages, press, top } = await withHome(t);
  press('platform');
  await tick();
  press('mac');
  await later(50);
  assert.equal(front(), 'this mac');
  const { length } = pages.places;
  press('platform');
  await tick();
  assert.equal(pages.places.length, length);
  assert.equal(front(), 'this mac');

  const second = await withHome(t);
  second.press('platform');
  await tick();
  assert.equal(second.top(), second.pages.view);
  await signIn(null);
  await later(700);
  assert.equal(second.front(), 'this mac');
  assert.notEqual(top(), undefined);
});
