import assert from 'node:assert/strict';
import test from 'node:test';
import { AppsRefused } from '../src/main/apps/calls.ts';
import { appsTable } from '../src/main/apps/table.ts';
import { somePins, withApps } from './window-apps-help.ts';
import { createOwnCalls, storeTable } from '../src/main/pages/own-calls.ts';
import { FirstStart } from '../src/main/this-mac/first-start.ts';
import {
  type BaseWindow,
  seen,
  shell,
  signIn,
  WebContentsView,
} from './fake-electron.ts';
import { contact, event } from './this-mac-help.ts';
import { withBoth } from './covers-help.ts';
import { at, refusal, tick } from './window-help.ts';

const { setLocked } = await import('../src/main/lock/state.ts');

test('the Apps page opens over the page, with an account and without one', async (t) => {
  for (const person of ['anna', null]) {
    const { marked, pages, press, top, web } = await withBoth(t, person);
    const before = web().length;
    press('apps');
    await tick();
    assert.equal(top(), pages.view);
    assert.deepEqual(pages.places, ['/apps']);
    assert.equal(marked().active, 'apps');
    assert.ok(pages.focused > 0);
    assert.notEqual(pages.colour, '');
    assert.deepEqual(pages.view?.bounds, {
      x: 256,
      y: 0,
      width: 1024,
      height: 860,
    });
    assert.equal(web().length, before);
  }
});

test('an app with a page here opens it for somebody without an account', async (t) => {
  const out = await withBoth(t, null);
  out.press('forms');
  await tick();
  assert.deepEqual(out.pages.places, ['/forms']);
  assert.equal(out.top(), out.pages.view);
  assert.equal(out.marked().active, 'forms');
  // One without still asks to sign in, and an account has the web app.
  out.press('mail');
  await tick();
  assert.deepEqual(out.pages.places, ['/forms', '/apps/mail/sign-in']);
  assert.equal(out.top(), out.pages.view);
  assert.equal(out.web().length, 0);
  const signedIn = await withBoth(t);
  signedIn.press('forms');
  await tick();
  assert.deepEqual(signedIn.pages.places, []);
});

for (const own of ['tools', 'tasks'])
  test(`${own} opens its page here with an account too`, async (t) => {
    for (const person of ['anna', null]) {
      const { marked, pages, press, top, web } = await withBoth(t, person);
      const before = web().length;
      press(own);
      await tick();
      assert.deepEqual(pages.places, [`/${own}`]);
      assert.equal(top(), pages.view);
      assert.equal(marked().active, own);
      // Tools has nothing to save. Tasks are on this Mac, for everybody.
      assert.equal(marked().saves, null);
      if (own === 'tasks') assert.equal(marked().here, true);
      assert.equal(web().length, before);
    }
  });

test('Lumen and the own pages take turns, and never stand there both', async (t) => {
  const { app, front, holds, lumen, marked, page, pages, press, top } =
    await withBoth(t);
  press('lumen');
  await tick();
  assert.equal(top(), lumen.view);
  press('apps');
  await tick();
  assert.equal(top(), pages.view);
  assert.equal(holds(lumen), false);
  // Lumen goes on behind it, and says so. It must not come to the front.
  app.coverChanged();
  assert.equal(top(), pages.view);
  assert.equal(marked().active, 'apps');
  press('lumen');
  await tick();
  assert.equal(top(), lumen.view);
  assert.equal(holds(pages), false);
  press('platform');
  await tick();
  await page(0).draw();
  await tick();
  assert.equal(front(), page(0));
  assert.equal(holds(lumen), false);
});

test('Back goes through the own pages first, then to what was there', async (t) => {
  const { app, holds, page, pages, press, top } = await withBoth(t);
  press('apps');
  await tick();
  pages.older = 1;
  app.back();
  await tick();
  assert.equal(top(), pages.view);
  app.back();
  await tick();
  await page(0).draw();
  await tick();
  assert.equal(holds(pages), false);
});

for (const kind of ['lumen', 'pages'] as const)
  test(`the window asks before it closes, and only once: ${kind}`, async (t) => {
    const both = await withBoth(t);
    const { app, page } = both;
    const cover = both[kind];
    both.press(kind === 'lumen' ? 'lumen' : 'apps');
    await tick();
    cover.stays = true;
    app.window.close();
    app.window.close();
    await tick();
    assert.equal(cover.asked, 1);
    assert.equal(app.window.isDestroyed(), false);
    assert.equal(both.top(), cover.view);
    assert.equal(page(0).destroyed, false);
    cover.stays = false;
    app.window.close();
    await tick();
    await tick();
    assert.equal(app.window.isDestroyed(), true);
  });

for (const kind of ['lumen', 'pages'] as const)
  test(`a fault does not keep the window open: ${kind}`, async (t) => {
    const both = await withBoth(t);
    both[kind].mayClose = async () => {
      throw new Error('stopped');
    };
    both.app.window.close();
    await tick();
    await tick();
    assert.equal(both.app.window.isDestroyed(), true);
  });

for (const kind of ['lumen', 'pages'] as const)
  test(`a page with unsaved text behind it is asked too: ${kind}`, async (t) => {
    const both = await withBoth(t);
    both.press(kind === 'lumen' ? 'lumen' : 'apps');
    await tick();
    both.page(0).unsaved = true;
    seen.answer = 0;
    both.app.window.close();
    await tick();
    await tick();
    assert.equal(seen.questions, 1);
    assert.equal(both.app.window.isDestroyed(), false);
    assert.equal(both.front(), both.page(0));
    assert.equal(both.holds(both[kind]), false);
  });

test('a lock hides Lumen and the own pages, and neither takes the keyboard', async (t) => {
  t.after(() => setLocked(false));
  for (const kind of ['lumen', 'pages'] as const) {
    const both = await withBoth(t);
    const { app, press, top } = both;
    const shown = () => (app.window as unknown as BaseWindow).stage;
    const cover = both[kind];
    press(kind === 'lumen' ? 'lumen' : 'apps');
    await tick();
    const { focused } = cover;
    setLocked(true);
    assert.equal(shown().shown, false);
    // It goes on behind the lock: its view changes, and a click arrives late.
    cover.view = null;
    app.coverChanged();
    cover.view = new WebContentsView({ webPreferences: { partition: 'new' } });
    app.coverChanged();
    press(kind === 'lumen' ? 'apps' : 'lumen');
    app.openApp('apps');
    await tick();
    assert.equal(cover.focused, focused);
    // It stands in the part that is hidden, and nowhere else.
    assert.equal(top(), cover.view);
    setLocked(false);
    assert.equal(cover.focused, focused + 1);
  }
});

test('until somebody has chosen how to start, the Apps page leads nowhere', async (t) => {
  const { app, pages, press } = await withBoth(
    t,
    null,
    new FirstStart('/dev/null/started', true)
  );
  press('apps');
  app.openApp('apps');
  await tick();
  assert.deepEqual(pages.places, []);
  assert.equal(pages.state, 'closed');
});

/** Never written: its folder does not exist. */
const openIn = (
  { ask }: { ask(name: string, value: unknown): Promise<unknown> },
  app: string
) => ask('open', { app });

test('the Apps page opens from the bar and says how things are', async (t) => {
  for (const person of ['anna', null]) {
    const { ask, pages, press, top, web } = await withApps(t, person);
    const before = web().length;
    press('apps');
    await tick();
    assert.equal(top(), pages.view);
    assert.deepEqual(pages.places, ['/apps']);
    assert.equal(web().length, before);
    const answer = await ask('state');
    assert.ok(answer.ok);
    const state = answer.value as Record<string, unknown>;
    assert.equal(state.signedIn, person !== null);
    assert.equal(state.offline, false);
    assert.equal(state.open, null);
  }
});

test('without an account, the Apps page opens what is here, the web, or asks', async (t) => {
  const out = await withApps(t, null);
  out.press('apps');
  await tick();
  await openIn(out, 'forms');
  assert.equal(out.pages.places.at(-1), '/apps/forms/sign-in');
  assert.equal(out.web().length, 0);
  await openIn(out, 'calendar');
  assert.equal(out.front(), 'this mac');
  assert.equal(out.marked().active, 'calendar');
  assert.equal(out.web().length, 0);
  await openIn(out, 'storefront');
  assert.equal(out.web().length, 1);
  assert.match(out.page(0).url, /^https:\/\/tuturuuu\.com\/storefront\/demo\?/);
});

test('with this Mac chosen, the Apps page asks the website for nothing', async (t) => {
  const out = await withApps(t, 'anna');
  out.pages.has = (app) => app === 'contacts' || app === 'tasks';
  out.choose('Only on this Mac');
  await tick();
  const loaded = () => out.web().map(({ history }) => [...history]);
  const before = loaded();
  const markedNow = () => [out.marked().active, out.marked().here];
  out.press('apps');
  await tick();
  assert.equal(out.top(), out.pages.view);
  await openIn(out, 'calendar');
  assert.equal(out.front(), 'this mac');
  assert.equal(out.app.desk().screen, 'calendar');
  assert.deepEqual(markedNow(), ['calendar', true]);
  for (const own of ['tasks', 'contacts']) {
    out.press('apps');
    await tick();
    await openIn(out, own);
    assert.equal(out.pages.places.at(-1), `/${own}`);
    assert.deepEqual(markedNow(), [own, true]);
  }
  assert.deepEqual(loaded(), before);
});

test('signed out, Back goes to the open page and not to the sign-in', async (t) => {
  const out = await withApps(t, null);
  out.press('apps');
  await tick();
  await openIn(out, 'storefront');
  await out.page(0).draw();
  await tick();
  assert.equal(out.front(), out.page(0));
  out.press('calendar');
  await tick();
  assert.equal(out.front(), 'this mac');
  const loaded = [...out.page(0).history];
  out.app.back();
  await tick();
  // It is shown again once it has drawn a new frame.
  await out.page(0).draw();
  await tick();
  assert.equal(out.front(), out.page(0));
  assert.equal(out.marked().active, 'storefront');
  assert.equal(out.web().length, 1);
  assert.deepEqual(out.page(0).history, loaded);

  // The menu of the libraries still leads to the sign-in.
  out.press('calendar');
  await tick();
  out.bar.ipc.emit('bar:press', {}, 'library');
  assert.ok(seen.menu);
  seen.menu.choose('Sign in');
  assert.equal(out.marked().active, 'user');
});

test('signing in from the page of an app goes on to that app', async (t) => {
  const out = await withApps(t, null);
  out.press('chat');
  await tick();
  assert.equal(out.pages.places.at(-1), '/apps/chat/sign-in');
  await out.ask('signIn', { app: 'chat' });
  assert.equal(out.holds(out.pages), false);
  assert.equal(out.web().length, 1);
  assert.match(out.page(0).url, /\/chat\/personal\?/);
});

/** What went to the system browser. */
function browser(t: test.TestContext): string[] {
  const opened: string[] = [];
  const open = async (url: string) => void opened.push(url);
  t.mock.method(shell, 'openExternal', open as typeof shell.openExternal);
  return opened;
}
const PAY = 'https://pay.tuturuuu.com/dashboard?source=sidebar-apps';
const STOCK = 'https://inventory.tuturuuu.com/personal?source=sidebar-apps';
/** Every address that a page of the window was ever sent to. */
const loads = ({ web }: { web(): { history: string[] }[] }) =>
  web().flatMap(({ history }) => history);

test('Pay and Inventory open in the browser, and the window stays as it is', async (t) => {
  const opened = browser(t);
  const out = await withApps(t, 'anna');
  const before = loads(out);
  assert.deepEqual(before, [at('/personal')]);
  // From the Apps page, which stays in front.
  out.press('apps');
  await tick();
  await openIn(out, 'pay');
  await openIn(out, 'inventory');
  assert.deepEqual(opened, [PAY, STOCK]);
  // The page under it would come to the front with its next frame.
  await out.page(0).draw();
  await tick();
  assert.equal(out.top(), out.pages.view);
  assert.equal(out.marked().waiting, false);
  // From the bar, where a person may keep them.
  out.press('pay');
  out.press('inventory');
  await tick();
  assert.deepEqual(opened, [PAY, STOCK, PAY, STOCK]);
  assert.equal(out.top(), out.pages.view);
  assert.equal(out.marked().active, 'apps');
  assert.equal(out.marked().waiting, false);
  // Over an app of this Mac too, which goes on being the marked one.
  out.press('tools');
  out.press('pay');
  await tick();
  assert.equal(opened.pop(), PAY);
  assert.equal(opened.length, 4);
  await out.page(0).draw();
  await tick();
  assert.equal(out.top(), out.pages.view);
  assert.equal(out.marked().active, 'tools');
  // From the screens of this Mac.
  out.app.openApp('mac');
  await tick();
  assert.equal(out.front(), 'this mac');
  await openIn(out, 'pay');
  assert.equal(opened.length, 5);
  assert.equal(out.front(), 'this mac');
  assert.equal(out.marked().waiting, false);
  // No page of the window was sent there, not even once.
  assert.deepEqual(loads(out), before);
  assert.equal(out.web().length, 1);
});

test('signing in from Pay or Inventory goes to Home, inside the window', async (t) => {
  const opened = browser(t);
  for (const app of ['pay', 'inventory']) {
    const out = await withApps(t, null);
    out.press(app);
    await tick();
    assert.equal(out.pages.places.at(-1), `/apps/${app}/sign-in`);
    await out.ask('signIn', { app });
    assert.deepEqual(loads(out), [at('/personal')], app);
  }
  assert.deepEqual(opened, []);
});

test('"Sign in" works on a page of the website that needs no account', async (t) => {
  // From the bar while the page is in front, from this Mac, and from Settings.
  for (const from of [null, 'platform', 'settings']) {
    const out = await withApps(t, null);
    await openIn(out, 'storefront');
    await out.page(0).draw();
    await tick();
    assert.equal(out.front(), out.page(0));
    if (from) out.press(from);
    await tick();
    out.press('user');
    await tick();
    // Without an account there is one web page, so "back" returns to the app.
    assert.equal(out.web().length, 1, `${from}`);
    assert.equal(out.page(0).url, at('/personal'), `${from}`);
    const { length } = out.page(0).history;
    await out.page(0).draw();
    await tick();
    assert.equal(out.front(), out.page(0));
    // Now it has begun, so the page comes back and is not loaded again.
    out.press('platform');
    await tick();
    assert.equal(out.front(), 'this mac');
    out.press('user');
    await tick();
    await out.page(0).draw();
    await tick();
    assert.equal(out.front(), out.page(0));
    assert.equal(out.web().length, 1);
    assert.equal(out.page(0).history.length, length);
  }
});

test('the page that asks to sign in for an app works over a web page', async (t) => {
  const out = await withApps(t, null);
  await openIn(out, 'storefront');
  await out.page(0).draw();
  await tick();
  out.press('chat');
  await tick();
  assert.equal(out.pages.places.at(-1), '/apps/chat/sign-in');
  await out.ask('signIn', { app: 'chat' });
  assert.equal(out.web().length, 1);
  assert.match(out.page(0).url, /\/chat\/personal\?/);
  // The page that asked goes once there is something else to see.
  await out.page(0).draw();
  await tick();
  assert.equal(out.holds(out.pages), false);
  assert.equal(out.front(), out.page(0));
});

test('with an account, an app that is open stays where the person is', async (t) => {
  const out = await withApps(t, 'anna');
  await openIn(out, 'chat');
  await out.page(1).draw();
  await tick();
  assert.equal(out.marked().active, 'chat');
  const count = out.web().length;
  out.press('apps');
  await tick();
  await openIn(out, 'chat');
  await out.page(1).draw();
  await tick();
  assert.equal(out.holds(out.pages), false);
  assert.equal(out.web().length, count);
  assert.equal(out.marked().active, 'chat');
});

test('an app with a page of its own is shown here, with an account too', async (t) => {
  for (const person of ['anna', null]) {
    const { app, front, pages, top, web } = await withApps(t, person);
    const before = web().length;
    app.apps.showHere('forms');
    await tick();
    assert.equal(top(), pages.view);
    assert.equal(pages.places.at(-1), '/forms');
    assert.equal(web().length, before);
    // Without a page it goes where the bar would lead.
    const count = pages.places.length;
    app.apps.showHere('calendar');
    await tick();
    assert.equal(pages.places.length, count);
    if (person === null) assert.equal(front(), 'this mac');
  }
});

test('what was saved without an account is found again after the sign-in', async (t) => {
  const out = await withApps(t, null);
  out.pages.has = (app) => app === 'contacts';
  const store = createOwnCalls([storeTable(out.thisMac)], () => true);
  const page = { project: null, isCurrent: () => true };
  const call = async (name: string, value: object = {}) => {
    const answer = await store(name, value, { wasClicked: () => true, page });
    assert.ok(answer.ok, name);
    return answer.value;
  };
  const fields = contact('Lan', { phones: '0900 000 000' });
  await call('add', { kind: 'contact', fields });
  const kept = await call('contacts');
  assert.match(JSON.stringify(kept), /"Lan"/);

  await signIn('anna');
  await tick();
  // The account knows nothing of Lan. Its library has to be chosen first.
  assert.equal(out.marked().here, true);
  out.choose('Online');
  await tick();
  await out.web().at(-1)?.draw();
  await tick();
  out.press('contacts');
  await tick();
  assert.match(out.web().at(-1)?.url ?? '', /\/contacts/);
  assert.equal(out.holds(out.pages), false);

  // The Apps page still has the one of this Mac, with Lan in it.
  out.press('apps');
  await tick();
  const count = out.web().length;
  const here = async () => (await offered(out))[1];
  // No event was saved, so the calendar doesn't stand there empty.
  assert.equal(await here(), 'contacts');
  await assert.rejects(out.ask('openHere', { app: 'calendar' }), AppsRefused);
  assert.ok((await out.ask('openHere', { app: 'contacts' })).ok);
  assert.equal(out.pages.places.at(-1), '/contacts');
  assert.equal(out.top(), out.pages.view);
  assert.deepEqual(await call('contacts'), kept);
  // The sidebar names this Mac again, so nothing is offered a second time.
  assert.equal(out.marked().here, true);
  assert.equal(await here(), '');
  out.choose('Online');
  await tick();
  await out.web().at(-1)?.draw();
  await tick();
  out.press('apps');
  await tick();

  const market = { kind: 'event', fields: event('Market') };
  const { id } = (await call('add', market)) as { id: string };
  assert.equal(await here(), 'calendar contacts');
  assert.ok((await out.ask('openHere', { app: 'calendar' })).ok);
  assert.equal(out.front(), 'this mac');
  assert.equal(out.app.desk().screen, 'calendar');
  assert.equal(out.marked().active, 'calendar');
  assert.equal(out.web().length, count);
  await call('remove', { kind: 'event', id });
  assert.deepEqual(await offered(out), ['contacts', ''], 'this Mac is chosen');
});

/** The pages that open here, and which of them may have entries. */
async function offered({ ask }: Awaited<ReturnType<typeof withApps>>) {
  const state = await ask('state');
  assert.ok(state.ok);
  const { own, kept } = state.value as { own: string[]; kept: string[] };
  return [own, kept].map((apps) => [...apps].sort().join(' '));
}

/** Signed in from the start, and only what the app does by itself. */
async function startedIn(t: test.TestContext) {
  const out = await withApps(t, 'anna');
  await out.thisMac.situation();
  await tick();
  assert.equal(out.thisMac.store, null);
  // The page may have asked before the look was done, so it is told.
  assert.equal(out.pages.told, 1);
  return offered(out);
}

test('signed in from the start, an empty Mac offers no events', async (t) => {
  assert.deepEqual(await startedIn(t), ['forms tasks tools', '']);
});

test('signed in from the start, a planner that cannot open is still offered', async (t) => {
  refusal.why = 'source';
  t.after(() => {
    refusal.why = null;
  });
  const kept = 'calendar forms';
  assert.deepEqual(await startedIn(t), [`${kept} tasks tools`, kept]);
});

test('a store that cannot be read does not close the Apps page', async (t) => {
  const out = await withApps(t, null);
  out.pages.has = (app) => app === 'contacts' || app === 'forms';
  const store = await out.thisMac.storeToWrite();
  store.add('contact', contact('Lan'));
  await signIn('anna');
  await out.app.desk().refresh();
  out.choose('Online');
  await tick();
  await out.web().at(-1)?.draw();
  await tick();
  assert.deepEqual(await offered(out), ['contacts forms', 'contacts']);
  const damaged = t.mock.method(store.db, 'prepare', () => {
    throw new Error('database disk image is malformed');
  });
  const unread = await offered(out);
  damaged.mock.restore();
  // Lan may still be there. No form was ever saved, so none can be lost.
  assert.equal(unread[1], 'calendar contacts');
});

test('the bar shows the apps that the person keeps there', async (t) => {
  const { ask, app, bar, pins } = await withApps(t, null);
  pins.changed = app.drawBar;
  const shown = () => decodeURIComponent(bar.url);
  assert.match(shown(), /data-app="tasks" class="out"/);
  assert.doesNotMatch(shown(), /data-app="worlds"/);
  await ask('pin', { app: 'worlds', on: true });
  assert.match(shown(), /data-app="worlds" class="out"/);
  assert.match(shown(), /data-app="worlds" class="in"/);
  await ask('pin', { app: 'tasks', on: false });
  assert.doesNotMatch(shown(), /data-app="tasks" class="out"/);
  assert.match(shown(), /data-app="tasks" class="in"/);
});

test('without a window the Apps page gets nothing', () => {
  const table = appsTable(() => null, somePins());
  const page = { project: null, isCurrent: () => true };
  assert.deepEqual(
    table.run('apps.state', {}, () => true, page),
    {
      ok: false,
      why: 'failed',
    }
  );
  assert.deepEqual(table.afterClick, [
    'apps.open',
    'apps.openHere',
    'apps.openShop',
    'apps.onlineTasks',
    'apps.onlineTrack',
    'apps.signIn',
  ]);
});

test('what saves on this Mac says so, and the chosen library stays', async (t) => {
  const { app, choose, front, marked, pages, press, top, web } =
    await withBoth(t);
  pages.has = (one) => one === 'finance' || one === 'forms';
  const library = () => [marked().here, marked().saves];
  assert.deepEqual(library(), [false, null]);
  // Neither keeps anything.
  for (const place of ['apps', 'settings']) {
    press(place);
    await tick();
    assert.equal(top(), pages.view);
    assert.deepEqual(library(), [false, null]);
  }
  // A page that keeps records here brings the sidebar to this Mac with it.
  const open = [
    [() => press('lumen'), false],
    [() => app.apps.showHere('finance'), true],
    [() => app.apps.showHere('forms'), true],
  ] as const;
  for (const [go, isHere] of open) {
    go();
    await tick();
    assert.deepEqual(library(), [isHere, 'mac']);
    choose('Online');
    await tick();
    // It comes back once it has drawn a new frame.
    const last = web().at(-1);
    await last?.draw();
    await tick();
    assert.equal(front(), last);
    assert.deepEqual(library(), [false, null]);
  }
  // An app of the grid opens in the library that was chosen.
  press('lumen');
  await tick();
  press('calendar');
  await tick();
  assert.match(web().at(-1)?.url ?? '', /\/calendar/);
  // It says so at once, and not only when the page is there.
  assert.deepEqual(library(), [false, null]);
  await web().at(-1)?.draw();
  await tick();
  assert.deepEqual(library(), [false, null]);

  choose('Only on this Mac');
  await tick();
  press('lumen');
  await tick();
  assert.deepEqual(library(), [true, 'mac']);
  press('calendar');
  await tick();
  assert.equal(front(), 'this mac');
  assert.equal(app.desk().screen, 'calendar');
  assert.deepEqual(library(), [true, 'mac']);
  // An app that is only on the website leads back to the account.
  press('mail');
  await tick();
  await web().at(-1)?.draw();
  await tick();
  assert.match(web().at(-1)?.url ?? '', /\/mail\//);
  assert.deepEqual(library(), [false, null]);
});
