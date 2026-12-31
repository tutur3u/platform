import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { KnownAnswer } from '../src/main/known-answer.ts';
import { Libraries } from '../src/main/libraries/libraries.ts';
import { readLibraries } from '../src/main/libraries/list.ts';
import { setLocked } from '../src/main/lock/state.ts';
import { firstLook } from '../src/shared/theme/look.ts';
import { type BaseWindow, seen } from './fake-electron.ts';
import { at, launch, openWindow, sidebar, tick } from './window-help.ts';

const { LOGO } = await import('../src/main/libraries/icons.ts');
const { useLook } = await import('../src/main/theme/theme.ts');

const TEAM = '11111111-1111-4111-8111-111111111111';
const FAKE = '22222222-2222-4222-8222-222222222222';
const OWN = '33333333-3333-4333-8333-333333333333';
const anna = { person: 'anna', session: '1' };

/** A window for an account with these libraries besides Anna's own. */
async function withLibraries(
  t: test.TestContext,
  names: Record<string, string> = { [TEAM]: 'Seeds & Co' },
  start = at('/personal')
) {
  const folder = mkdtempSync(join(tmpdir(), 'libraries-'));
  const now = { names, asked: 0 };
  const libraries = new Libraries({
    webFor: () => ({
      async fetch() {
        now.asked += 1;
        return Response.json([
          { id: OWN, name: 'Anna', personal: true },
          ...Object.entries(now.names).map(([id, name]) => ({ id, name })),
        ]);
      },
    }),
    person: async () => anna,
    known: new KnownAnswer(join(folder, 'libraries.json'), readLibraries),
    isOffline: () => false,
  });
  sidebar.libraries = libraries;
  t.after(() => {
    sidebar.libraries = null;
    rmSync(folder, { recursive: true });
  });
  const opened = await openWindow(t, start);
  libraries.signInSettled(anna);
  await tick();
  /** Opens the menu, and gives what stands in it. */
  const menu = () => {
    opened.bar.ipc.emit('bar:press', {}, 'library');
    assert.ok(seen.menu);
    return seen.menu;
  };
  return { ...opened, libraries, menu, now };
}

test('the sidebar names the library, and its menu all of them', async (t) => {
  const { bar, marked, menu } = await withLibraries(t);
  assert.deepEqual([marked().library, marked().picture], ['Anna', LOGO]);
  assert.deepEqual(
    menu().items.map(({ label, type, enabled, checked }) =>
      type === 'separator'
        ? '-'
        : [label, enabled === false ? 'heading' : Boolean(checked)]
    ),
    [
      ['In your account', 'heading'],
      ['Anna', true],
      ['Seeds && Co', false],
      ['Create or join a workspace on Home', false],
      '-',
      ['On this computer', 'heading'],
      ['Only on this Mac', false],
    ]
  );
  // The page of the sidebar gets the one name as text, and no address.
  assert.doesNotMatch(bar.url, /Anna|Seeds/);
  assert.doesNotMatch(JSON.stringify(bar.last.get('bar:state')), /Seeds|3333/);
});

test('the buttons of the window have their room, except in full screen', async (t) => {
  const { app, bar, menu } = await withLibraries(t);
  const window = app.window as unknown as BaseWindow;
  const full = () => {
    const [state] = bar.last.get('bar:state') as [{ full: boolean }];
    return state.full;
  };
  assert.equal(window.options.titleBarStyle, 'hidden');
  assert.equal(full(), false);
  assert.deepEqual(menu().at, { x: 12, y: 96 });
  window.full = true;
  window.emit('enter-full-screen');
  assert.equal(full(), true);
  assert.deepEqual(menu().at, { x: 12, y: 96 });
  window.full = false;
  window.emit('leave-full-screen');
  assert.equal(full(), false);
});

test('the menu of the libraries opens under its button', async (t) => {
  t.after(() => useLook(firstLook()));
  const { app, bar, menu } = await withLibraries(t);
  const window = app.window as unknown as BaseWindow;
  const places = () =>
    (['100', '130'] as const).map((textSize) => {
      useLook({ ...firstLook(), textSize });
      const { x, y } = menu().at as { x: number; y: number };
      return [x, y];
    });
  const both = () => {
    window.full = false;
    const usual = places();
    window.full = true;
    return [usual, places()];
  };
  const open = [
    [12, 96],
    [16, 109],
  ];
  assert.deepEqual(both(), [open, open]);
  bar.ipc.emit('bar:press', {}, 'fold');
  const folded = [
    [20, 96],
    [15, 109],
  ];
  assert.deepEqual(both(), [folded, folded]);
});

test('another library opens with the app that is open', async (t) => {
  const { marked, menu, page, web } = await withLibraries(
    t,
    { [TEAM]: 'Garden Team' },
    at('/drive/personal')
  );
  menu().choose('Garden Team');
  await tick();
  assert.equal(page(0).url, launch(`/drive/${TEAM}`));
  assert.equal(web().length, 1);
  const { library, active } = marked();
  assert.deepEqual([library, active], ['Garden Team', 'drive']);

  // The one that is open stays as it was left.
  const count = page(0).history.length;
  menu().choose('Garden Team');
  await tick();
  assert.equal(page(0).history.length, count);
});

test('the row below the libraries opens Home, with their switcher', async (t) => {
  const { choose, front, marked, menu, web } = await withLibraries(
    t,
    undefined,
    at(`/tasks/${TEAM}`)
  );
  const JOIN = 'Create or join a workspace on Home';
  menu().choose(JOIN);
  await tick();
  const home = web().find(({ url }) => url === launch(`/${TEAM}`));
  assert.ok(home, 'the library stays');
  await home.draw();
  await tick();
  assert.equal(front(), home);
  assert.deepEqual(
    [marked().active, marked().library],
    ['platform', 'Seeds & Co']
  );
  // Home keeps the switcher of the website: the row leads to it.
  const event = { returnValue: '' };
  home.ipc.emit('page:beside', event, home.url);
  assert.equal(event.returnValue, 'apps');

  // From this Mac it opens Home of the account, and not the one of this Mac.
  choose('Only on this Mac');
  await tick();
  assert.equal(marked().here, true);
  menu().choose(JOIN);
  await tick();
  await home.draw();
  await tick();
  assert.equal(front(), home);
  assert.equal(marked().here, false);
});

test('the row to Home waits while nothing may leave this Mac', async (t) => {
  const { libraries, menu } = await withLibraries(t);
  const row = () =>
    menu().items.find(({ label }) => label?.startsWith('Create or join'));
  assert.equal(row()?.enabled, true);
  Object.defineProperty(libraries, 'isOffline', { value: true });
  assert.equal(row()?.enabled, false);
});

test('an open page shows its switcher again when the names go', async (t) => {
  const { libraries, page } = await withLibraries(
    t,
    undefined,
    at(`/tasks/${TEAM}`)
  );
  const event = { returnValue: '' };
  page(0).ipc.emit('page:beside', event, at(`/tasks/${TEAM}`));
  assert.equal(event.returnValue, 'apps library');
  page(0).last.delete('page:beside');
  // The sign-in can't be read for a moment.
  libraries.signInSettled(undefined);
  assert.equal(page(0).last.get('page:beside')?.[0], 'apps');
  // The names come back, and nothing in this document moves once more.
  page(0).last.delete('page:beside');
  libraries.signInSettled(anna);
  await tick();
  assert.ok(libraries.at(TEAM));
  assert.equal(page(0).last.get('page:beside'), undefined);
  page(0).emit('did-navigate-in-page', {}, at(`/tasks/${TEAM}`), true);
  assert.equal(page(0).last.get('page:beside')?.[0], 'apps');
});

test('typed text is asked about before another library opens', async (t) => {
  const { marked, menu, page } = await withLibraries(t);
  page(0).unsaved = true;
  seen.answer = 0;
  menu().choose('Seeds && Co');
  await tick();
  assert.equal(seen.questions, 1);
  assert.equal(page(0).unsaved, true);
  assert.equal(page(0).url, at('/personal'));
  assert.equal(marked().library, 'Anna');
});

test('from this Mac, the chosen library opens and not the last one', async (t) => {
  const { choose, front, marked, menu, page } = await withLibraries(t);
  choose('Only on this Mac');
  await tick();
  assert.equal(marked().here, true);
  menu().choose('Seeds && Co');
  await tick();
  // This Mac stays until the other page has drawn.
  assert.deepEqual([marked().here, marked().leaving], [true, true]);
  await page(0).draw();
  await tick();
  assert.equal(front(), page(0));
  assert.equal(page(0).url, launch(`/${TEAM}`));
  assert.deepEqual([marked().here, marked().library], [false, 'Seeds & Co']);
});

test('a library online with the name of this Mac is not this Mac', async (t) => {
  const { front, marked, menu, page } = await withLibraries(t, {
    [FAKE]: 'Only on this Mac',
  });
  const open = menu();
  const same = open.items.filter((item) => item.label === 'Only on this Mac');
  assert.equal(same.length, 2);
  // Clicks the first of them, which stands under "In your account".
  open.choose('Only on this Mac');
  await tick();
  assert.equal(front(), page(0));
  assert.equal(page(0).url, launch(`/${FAKE}`));
  // The sidebar draws the sign of the account beside it, and not the Mac.
  const { here, library } = marked();
  assert.deepEqual([here, library], [false, 'Only on this Mac']);
});

test('a chosen library that is gone opens nothing', async (t) => {
  t.after(() => setLocked(false));
  const { libraries, menu, now, page } = await withLibraries(t);
  const open = menu();
  now.names = {};
  libraries.signInSettled({ person: 'ben', session: '1' });
  libraries.signInSettled(anna);
  await tick();
  assert.equal(libraries.at(TEAM), null);
  open.choose('Seeds && Co');
  await tick();
  assert.deepEqual(page(0).history, [at('/personal')]);

  // One that is still there, but behind the lock.
  now.names = { [TEAM]: 'Seeds & Co' };
  libraries.signInSettled({ person: 'ben', session: '1' });
  libraries.signInSettled(anna);
  await tick();
  assert.ok(libraries.at(TEAM));
  const late = menu();
  setLocked(true);
  late.choose('Seeds && Co');
  await tick();
  assert.deepEqual(page(0).history, [at('/personal')]);
});

test('with this Mac chosen, only the open menu asks the account', async (t) => {
  const { choose, libraries, marked, menu, now } = await withLibraries(t);
  choose('Only on this Mac');
  await tick();
  assert.equal(now.asked, 1);
  // The names are gone, as after a start with this Mac in front.
  libraries.signInSettled(null);
  libraries.signInSettled(anna);
  await tick();
  assert.equal(marked().here, true);
  assert.equal(now.asked, 1);
  menu();
  await tick();
  assert.equal(now.asked, 2);
  assert.equal(libraries.all.length, 2);
});

test('a page hides its switcher only if it could from its start', async (t) => {
  const { libraries, page } = await withLibraries(t, undefined, at('/tasks'));
  const url = (id: string) => at(`/tasks/${id}`);
  const ask = (address: string) => {
    const event = { returnValue: '' };
    page(0).ipc.emit('page:beside', event, address);
    return event.returnValue;
  };
  const moves = (address: string) => {
    page(0).emit('did-navigate-in-page', {}, address, true);
    return page(0).last.get('page:beside')?.[0];
  };
  assert.equal(ask(url('personal')), 'apps library');
  assert.equal(moves(url(TEAM)), 'apps library');
  // The sidebar has no name for this one, so the page shows it.
  assert.equal(moves(url(FAKE)), 'apps');
  // Without the names, the switcher is there, and stays when they arrive.
  libraries.signInSettled(null);
  assert.equal(ask(url(TEAM)), 'apps');
  libraries.signInSettled(anna);
  await tick();
  assert.ok(libraries.at(TEAM));
  assert.equal(moves(url(TEAM)), 'apps');
  assert.equal(ask(url(TEAM)), 'apps library');
  assert.equal(ask(null as unknown as string), '');
});
