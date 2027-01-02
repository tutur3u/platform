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

test('This Mac and the account open the same Home, and each keeps its place', async (t) => {
  const home = await withHome(t);
  const { app, choose, last, marked, pages, press, top } = home;
  press('platform');
  await tick();
  assert.equal(app.place?.(), 'account');
  for (let turn = 0; turn < 2; turn += 1) {
    choose('Only on this Mac');
    await later(50);
    assert.equal(top(), pages.view);
    assert.equal(pages.item, 'home');
    assert.equal(app.place?.(), 'mac');
    const { active, here, saves } = marked();
    assert.deepEqual([active, here, saves], ['platform', true, 'mac']);
    assert.equal(last()?.[1], true);
    // The item Home is that same one, and opens nothing else.
    const { length } = pages.places;
    press('platform');
    await tick();
    assert.equal(pages.places.length, length);
    assert.equal(app.place?.(), 'mac');
    choose('Online');
    await later(50);
    assert.equal(top(), pages.view);
    assert.equal(app.place?.(), 'account');
    assert.deepEqual([marked().active, marked().here], ['platform', false]);
  }
});

test('without its switch, This Mac keeps the earlier Home', async (t) => {
  const { app, choose, front, pages } = await withHome(t, false);
  choose('Only on this Mac');
  await later(50);
  assert.equal(front(), 'this mac');
  assert.deepEqual(pages.places, []);
  assert.equal(app.place?.(), 'mac');
});

test('a sign-out ends on Home of this Mac', async (t) => {
  const { app, last, marked, pages, press, top } = await withHome(t);
  press('platform');
  await tick();
  await signIn(null);
  await later(700);
  assert.equal(top(), pages.view);
  assert.equal(pages.item, 'home');
  assert.equal(app.apps.isHere(), true);
  assert.equal(marked().here, true);
  assert.equal(last()?.[1], true);
});

test('a page of Home that is lost makes way for the earlier one', async (t) => {
  const { app, choose, front, pages, press, top } = await withHome(t);
  choose('Only on this Mac');
  await later(50);
  assert.equal(top(), pages.view);
  pages.state = 'failed';
  app.coverChanged();
  await later(50);
  assert.equal(front(), 'this mac');
  // It does not come back by itself, or it would flicker for ever.
  app.drawBar();
  await later(50);
  assert.equal(front(), 'this mac');
  // Somebody asks for it once more.
  press('platform');
  await later(50);
  assert.equal(top(), pages.view);
});

test('a task that is being typed is added before the account comes', async (t) => {
  const { app, choose, pages, top } = await withHome(t);
  choose('Only on this Mac');
  await later(50);
  pages.saved = 0;
  // It can't be saved, so Home of this Mac stays with it.
  pages.saves = false;
  choose('Online');
  await later(50);
  assert.equal(pages.saved, 1);
  assert.equal(app.place?.(), 'mac');
  assert.equal(top(), pages.view);
  app.choosePlace?.('account');
  await later(50);
  assert.equal(pages.saved, 2);
  assert.equal(app.place?.(), 'mac');
  pages.saves = true;
  choose('Online');
  await later(50);
  assert.equal(pages.saved, 3);
  assert.equal(app.place?.(), 'account');
  // The account has nothing like that to wait for.
  choose('Only on this Mac');
  await later(50);
  assert.equal(pages.saved, 3);
});

test('Back from an app to Home stays on this Mac', async (t) => {
  const { app, choose, marked, pages, press, top } = await withHome(t);
  pages.has = (name) => name === 'habits';
  press('platform');
  await tick();
  choose('Only on this Mac');
  await later(50);
  assert.equal(app.place?.(), 'mac');
  // As the real pages do, it still names Home until Habits has drawn.
  pages.go = (place) => {
    pages.places.push(place);
    pages.isDrawn = false;
  };
  app.openApp('habits');
  await tick();
  assert.deepEqual([pages.places.at(-1), pages.item], ['/habits', 'home']);
  assert.equal(app.place?.(), 'mac');
  pages.item = 'habits';
  pages.isDrawn = true;
  app.coverChanged();
  assert.equal(app.place?.(), 'mac');
  assert.equal(marked().here, true);
  // Its Back leads to the page before it, which was Home.
  pages.back = () => {
    pages.item = 'home';
    app.coverChanged();
    return true;
  };
  app.back();
  assert.equal(top(), pages.view);
  assert.equal(app.place?.(), 'mac');
  assert.equal(marked().here, true);
});

test('a window that closes while Home is being opened ends without a fault', async (t) => {
  const { app, choose, now, pages } = await withHome(t);
  choose('Only on this Mac');
  await later(50);
  now.isOn = false;
  app.drawBar();
  await tick();
  const { length } = pages.places;
  // Home comes only after whatever is being drawn now has found its place.
  now.isOn = true;
  app.drawBar();
  app.window.destroy();
  await tick();
  assert.equal(pages.places.length, length);
  // Whatever else ends only now finds no window, and does nothing either.
  app.openApp('platform');
  app.openAt(launch('/personal'), false);
  app.drawBar();
  await later(50);
  assert.equal(pages.places.length, length);
});
