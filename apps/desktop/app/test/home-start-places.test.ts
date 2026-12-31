import assert from 'node:assert/strict';
import test from 'node:test';
import type { Planner } from '../src/main/home/here.ts';
import { Notes } from '../src/main/this-mac/notes.ts';
import { ThisMac } from '../src/main/this-mac/this-mac.ts';
import type { AppWindow } from '../src/main/app-window.ts';
import type { Libraries } from '../src/main/libraries/libraries.ts';
import type { Page } from '../src/main/pages/bridge.ts';
import type { OwnPages } from '../src/main/pages/own-pages.ts';
import type { HomeState } from '../src/shared/home.ts';
import { session } from './fake-electron.ts';
import { aMac, event, NAMES, task } from './this-mac-help.ts';
import {
  account,
  startHome,
  setLocked,
  gate,
  MINE,
  EVENT,
  website,
  settled,
  signIn,
  start,
} from './home-start-help.ts';

/** The planner of this Mac with one task and one event of today. */
async function aPlanner(t: test.TestContext): Promise<Planner> {
  const mac = await aMac(t);
  mac.clock.now = new Date();
  const thisMac = new ThisMac({
    places: mac.places,
    keychain: mac.chain.keychain,
    now: () => new Date(),
    names: NAMES,
    refused: async () => null,
    copyFailed() {},
  });
  t.after(() => thisMac.close());
  const store = await thisMac.storeToWrite();
  store.add('task', task(store.lists()[0]!.id, 'Local task'));
  const start = Date.now();
  store.add('event', event('Local event', { start, end: start + 3_600_000 }));
  return { thisMac, notes: new Notes(thisMac, Date.now) };
}

const { HERE_NAMES } = await import('../src/main/home/here-table.ts');

test('a page of one place never gets an answer of the other one', async (t) => {
  const planner = await aPlanner(t);
  const { asked, call, home, now, told } = await start(t, true, planner);
  const [first, second, third] = [{}, {}, {}] as Page[];
  const ask = async (page: Page, name = 'home.state', value: object = {}) =>
    (await call(name, value, page)) as { ok: boolean; value?: unknown };
  const theirs = await ask(first!);
  assert.match(JSON.stringify(theirs), /My event/);
  const { layoutSession: old } = theirs.value as HomeState;
  const found = await ask(first!, 'home.find', { session: old, typed: 'my' });
  assert.match(JSON.stringify(found), /My event/);
  // The account has none of the calls that read this Mac.
  for (const name of HERE_NAMES)
    assert.equal((await ask(first!, name, { session: old })).ok, false);
  const [{ length }, anew] = [asked, now.anew];
  now.here = true;
  // It asks before the window has said anything.
  assert.equal((await ask(first!)).ok, false);
  assert.equal(now.anew, anew + 1);
  assert.equal(told.at(-1), 'changing');
  home.at('personal', true);
  assert.equal(now.anew, anew + 1);
  const mine = await ask(second!);
  assert.match(JSON.stringify(mine), /Local event/);
  assert.match(JSON.stringify(mine), /Local task/);
  assert.doesNotMatch(JSON.stringify(mine), /My event|anna/);
  const { layoutSession: session } = mine.value as HomeState;
  assert.notEqual(session, old);
  assert.equal((await ask(first!)).ok, false);
  assert.equal((await ask(second!, 'home.tasks', { session: old })).ok, false);
  await settled(50);
  assert.equal(asked.length, length, 'the account heard of it');
  // Back in the account, with an answer of this Mac still under way.
  const late = ask(second!);
  now.here = false;
  home.at('personal', true);
  assert.equal((await late).ok, false);
  assert.equal((await ask(second!)).ok, false);
  const again = JSON.stringify(await ask(third!));
  assert.doesNotMatch(again, /Local/);
  const value = { session, show: 'open' };
  assert.equal((await ask(third!, 'home.tasks', value)).ok, false);
});

test('the layout belongs to the place, and this Mac has one for everybody', async (t) => {
  const { home, now } = await start(t, true, await aPlanner(t));
  const theirs = home.layoutScope();
  assert.equal(theirs?.person, 'anna');
  assert.equal(theirs?.isHere, undefined);
  now.here = true;
  home.at('personal', true);
  const mine = home.layoutScope();
  assert.deepEqual([mine?.person, mine?.isHere], ['', true]);
  signIn('ben');
  await settled();
  assert.deepEqual(home.layoutScope(), mine);
});

test('a lock leaves the page of this Mac as it is, and nothing goes to an account', async (t) => {
  const { asked, call, home, now } = await start(t, true, await aPlanner(t));
  now.here = true;
  home.at('personal', true);
  await settled(50);
  const [{ length }, { anew }] = [asked, now];
  const page = {} as Page;
  assert.equal((await call('home.state', {}, page)).ok, true);
  setLocked(true);
  setLocked(false);
  assert.equal(now.anew, anew);
  assert.equal((await call('home.state', {}, page)).ok, true);
  assert.equal(asked.length, length);
});

test('Home of this Mac opens only its own places, and signs in where it must', async (t) => {
  const planner = await aPlanner(t);
  const { call, home, now, opened, shown } = await start(t, true, planner);
  now.here = true;
  home.at('personal', true);
  const open = async (way: object) => (await call('home.open', way)).ok;
  assert.equal(await open({ what: 'event', key: EVENT }), true);
  assert.equal(await open({ what: 'list', key: EVENT }), true);
  assert.equal(await open({ see: 'tasks' }), true);
  assert.equal(await open({ see: 'habits' }), true);
  assert.equal(await open({ see: 'mira' }), true);
  now.signedIn = false;
  assert.equal(await open({ see: 'website' }), true);
  assert.deepEqual(shown, [
    ['calendar', EVENT],
    ['tasks', EVENT],
    ['tasks', undefined],
    ['habits'],
    ['lumen'],
    ['user'],
  ]);
  assert.deepEqual(opened, []);
  for (const way of [
    { what: 'chat', key: EVENT },
    { what: 'event', key: '../x' },
    { what: 'event', key: EVENT, more: 1 },
    { see: 'settings' },
    { see: 'https://tuturuuu.com' },
    {},
  ])
    assert.equal(await open(way), false, JSON.stringify(way));
  assert.equal(shown.length, 6);
});

test('Open Mira opens the chat in the app with an account too, never a second Home', async (t) => {
  const { asked, call, now, opened, shown } = await start(t);
  const { length } = asked;
  const open = (way: object) => call('home.open', way).ok;
  assert.equal(open({ see: 'mira' }), true);
  assert.deepEqual(shown, [['lumen']]);
  // Without a chat in the app it says so, and still doesn't open the website.
  now.chat = false;
  assert.equal(open({ see: 'mira' }), false);
  now.chat = true;
  now.window = false;
  assert.equal(open({ see: 'mira' }), false);
  now.window = true;
  assert.equal(shown.length, 1);
  assert.deepEqual(opened, []);
  // The website's own Home still opens where somebody asks for it by name.
  assert.equal(open({ see: 'website' }), true);
  assert.equal(opened.length, 1);
  assert.equal(asked.length, length);
});

test('a chat of the website opens nothing, as no address leads to it', async (t) => {
  const { call, home, opened, shown } = await start(t);
  const answer = website.fetch;
  const row = {
    id: EVENT,
    title: 'Bread',
    created_at: new Date().toISOString(),
  };
  website.fetch = async (url, init) =>
    url.includes('/ai/chats') ? Response.json([row]) : answer(url, init);
  signIn('ben');
  await settled(800);
  home.at('personal', true);
  await settled(50);
  const { recent } = call('home.state').value as HomeState;
  const key = recent.status === 'known' && recent.rows[0]?.key;
  assert.ok(key);
  assert.equal(call('home.open', { what: 'chat', key }).ok, false);
  assert.deepEqual([opened, shown], [[], []]);
});

/** This Mac chosen while an account is signed in, with Home in front. */
async function hereWithAccount(t: test.TestContext) {
  const out = await start(t, true, await aPlanner(t));
  out.now.here = true;
  out.home.at('personal', true);
  await settled(50);
  const page = {} as Page;
  const { value } = await out.call('home.state', {}, page);
  const { layoutSession } = value as HomeState;
  const { anew } = out.now;
  out.told.length = 0;
  /** The page was not told to clear anything, nor loaded again. */
  const isUntouched = async () => {
    assert.deepEqual(
      out.told.filter((reason) => reason !== undefined),
      []
    );
    assert.equal(out.now.anew, anew);
    const state = await out.call('home.state', {}, page);
    assert.equal((state.value as HomeState).layoutSession, layoutSession);
  };
  return { ...out, isUntouched, page };
}

for (const [name, change] of [
  ['a lock', () => [true, false].forEach((is) => setLocked(is))],
  ['a renewal of the sign-in', () => signIn('anna', 7200)],
  ['another person', () => signIn('ben')],
] as const)
  test(`${name} leaves what is typed on Home of this Mac`, async (t) => {
    const { asked, isUntouched } = await hereWithAccount(t);
    const { length } = asked;
    change();
    await settled(800);
    await isUntouched();
    assert.equal(asked.length, length);
  });

test('a workspace that is known late leaves Home of this Mac as it is', async (t) => {
  const { home, isUntouched, now, tell } = await hereWithAccount(t);
  now.sure = false;
  tell();
  now.sure = true;
  tell();
  home.at('team', true);
  await settled(50);
  await isUntouched();
});

test('the first place that a window says is no change of place', async (t) => {
  const planner = await aPlanner(t);
  const now = { on: true, window: null as AppWindow | null };
  const told: unknown[] = [];
  const libraries = {
    ...{ at: () => MINE, hold: () => () => null, onChange: () => () => {} },
  } as unknown as Libraries;
  const pages = {
    ...{ item: 'home', has: () => true },
    changed: (reason?: string) => void (reason && told.push(reason)),
    loadAnew: () => void told.push('anew'),
  } as unknown as OwnPages;
  const home = startHome(
    { isOn: () => now.on },
    () => libraries,
    () => ({ window: now.window, pages, planner }),
    false
  );
  t.after(() => {
    now.on = false;
    home.turned();
  });
  const page = {} as Page;
  const ask = () => home.table.run('home.state', {}, () => true, page);
  // Nobody can say yet whose Home it is.
  assert.equal((await ask()).ok, false);
  now.window = {
    apps: {
      isHere: () => true,
      isOffline: () => false,
      isSignedIn: () => true,
    },
  } as unknown as AppWindow;
  home.at('personal', true);
  await settled(50);
  assert.equal((await ask()).ok, true);
  assert.deepEqual(told, []);
});

test('nothing of the account stays in memory while this Mac is chosen', async (t) => {
  const { asked, call, home, now } = await start(t, true, await aPlanner(t));
  const { length } = asked;
  now.here = true;
  home.at('personal', true);
  now.here = false;
  // Not seen, so nothing is asked for yet, and nothing was kept either.
  home.at('personal', false);
  const { value } = call('home.state', {}, {} as Page);
  assert.equal((value as HomeState).agenda.status, 'loading');
  assert.equal(asked.length, length);
  home.at('personal', true);
  await settled(50);
  assert.equal(asked.length, length + 3);
});

test('in Offline mode Home of this Mac works, and that of the account sends nothing', async (t) => {
  const planner = await aPlanner(t);
  const { asked, call, home, now, title } = await start(t, true, planner);
  const { length } = asked;
  assert.equal(length, 3);
  gate.set(true);
  // Whatever would make Home of the account ask, while it still stands there.
  home.at('personal', false);
  home.at('team', true);
  home.at('personal', true);
  call('home.refresh');
  signIn('anna', 7200);
  await settled(800);
  // The window turns to this Mac, as it does in this mode.
  now.here = true;
  home.at('personal', true);
  const page = {} as Page;
  const read = async () => (await call('home.state', {}, page)).value;
  const { here, layoutSession: session } = (await read()) as HomeState;
  const names = { name: 'Typed offline', description: '' };
  const rest = { priority: null, start: null, end: null, completed: null };
  const fields = { ...names, ...rest, list: here!.lists[0]!.id };
  const value = { session, id: EVENT, fields };
  assert.equal((await call('home.add', value, page)).ok, true);
  const mine = JSON.stringify(await read());
  assert.match(mine, /Local task/);
  assert.match(mine, /Typed offline/);
  assert.doesNotMatch(mine, /My event|Team event/);
  assert.equal(asked.length, length, 'the account was asked');
  // Off again: the new page of the account asks, once.
  gate.set(false);
  now.here = false;
  home.at('personal', true);
  call('home.refresh');
  await settled(50);
  assert.equal(asked.length, length + 3);
  assert.equal(title(), 'My event');
});

test('a turn to the account with Home in front is a visit, whoever notices it first', async (t) => {
  const { asked, call, home, now, title } = await start(
    ...([t, true, await aPlanner(t)] as const)
  );
  now.here = true;
  home.at('personal', true);
  // So near its end that only a visit may renew it.
  signIn('anna', 60);
  await settled(300);
  const { length } = asked;
  now.here = false;
  call('home.state');
  home.at('personal', true);
  await settled(50);
  assert.equal(asked.length, length + 3);
  assert.equal(title(), 'My event');
});
