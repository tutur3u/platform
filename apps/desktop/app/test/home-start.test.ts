import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import type { AppWindow } from '../src/main/app-window.ts';
import type { Libraries } from '../src/main/libraries/libraries.ts';
import type { Library } from '../src/main/libraries/list.ts';
import type { Page } from '../src/main/pages/bridge.ts';
import type { OwnPages } from '../src/main/pages/own-pages.ts';
import type { HomeState } from '../src/shared/home.ts';
import { session } from './fake-electron.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { startHome } = await import('../src/main/home/start.ts');
const { setLocked } = await import('../src/main/lock/state.ts');
const { SESSION_PARTITION } = await import('../src/main/config.ts');

const MINE: Library = {
  ...{ id: '11111111-1111-4111-8111-111111111111', name: 'Mine' },
  personal: true,
};
const TEAM: Library = {
  ...{ id: '22222222-2222-4222-8222-222222222222', name: 'Team' },
  personal: false,
};
const EVENT = '33333333-3333-4333-8333-333333333333';
const website = session.fromPartition(SESSION_PARTITION) as unknown as {
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  cookies: {
    value: string;
    emit(name: string, event: object, cookie: object): void;
    listenerCount(name: string): number;
  };
};
const settled = (ms = 160) => new Promise((resolve) => setTimeout(resolve, ms));

/** The cookie of somebody whose sign-in lasts for an hour, or this long. */
function be(person: string | null, seconds = 3600): void {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const exp = Date.now() / 1000 + seconds;
  const claims = { sub: person, session_id: person, aal: 'aal1', exp };
  website.cookies.value = person
    ? `base64-${part({ access_token: `x.${part(claims)}.x` })}`
    : '';
}
function signIn(person: string | null, seconds?: number): void {
  be(person, seconds);
  website.cookies.emit('changed', {}, { name: 'sb-test-auth-token' });
}

async function start(t: test.TestContext, on = true) {
  const now = { on, here: false, sure: true, anew: 0, window: true };
  const asked: string[] = [];
  const opened: [string, boolean][] = [];
  const listeners = new Set<() => void>();
  website.fetch = async (url) => {
    asked.push(url.replace('https://tuturuuu.com', ''));
    if (url.includes('/ai/chats')) return Response.json([]);
    if (url.includes('/users/me/tasks')) {
      const none = { overdue: [], today: [], upcoming: [] };
      return Response.json({ ...none, totalActiveTasks: 0 });
    }
    const team = url.includes(TEAM.id);
    const row = {
      ...{ id: EVENT, title: team ? 'Team event' : 'My event', color: 'red' },
      start_at: new Date().toISOString(),
      end_at: new Date().toISOString(),
    };
    return Response.json({ data: [row] });
  };
  be('anna');
  const libraries = {
    at: (word: string) => (word === 'personal' ? MINE : TEAM),
    hold: (library: Library) => () => (now.sure ? library : null),
    onChange(run: () => void) {
      listeners.add(run);
      return () => listeners.delete(run);
    },
  } as unknown as Libraries;
  const window = {
    apps: { isHere: () => now.here, isOffline: () => false },
    openAt: (address: string, isExact: boolean) =>
      opened.push([address, isExact]),
  } as unknown as AppWindow;
  const pages = {
    item: 'home',
    changed() {},
    loadAnew: () => void (now.anew += 1),
  } as unknown as OwnPages;
  let starts = 0;
  const home = startHome(
    { isOn: () => now.on },
    () => {
      starts += 1;
      return libraries;
    },
    () => ({ window: now.window ? window : null, pages })
  );
  t.after(() => {
    now.on = false;
    home.turned();
    setLocked(false);
  });
  home.at('personal', true);
  await settled(50);
  const call = (name: string, value: object = {}) =>
    home.table.run(name, value, () => true, {} as Page) as {
      ok: boolean;
      value?: unknown;
    };
  const title = () => {
    const state = call('home.state').value as HomeState | null | undefined;
    const part = state?.agenda;
    return part?.status === 'known' ? part.rows[0]?.title : null;
  };
  const tell = () => {
    for (const run of listeners) run();
  };
  return {
    ...{ asked, call, home, listeners, now, opened, tell, title },
    starts: () => starts,
  };
}

test('with the switch off it asks nothing, follows nobody and answers nothing', async (t) => {
  const before = website.cookies.listenerCount('changed');
  const { asked, call, home, listeners, starts } = await start(t, false);
  home.at('personal', true);
  signIn('ben');
  await settled();
  assert.equal(home.isOn(), false);
  assert.deepEqual(asked, []);
  assert.equal(starts(), 0);
  assert.equal(listeners.size, 0);
  assert.equal(website.cookies.listenerCount('changed'), before);
  for (const name of home.table.names) assert.equal(call(name).ok, false, name);
});

test('the switch turns it on, and off again without anything left', async (t) => {
  const { asked, call, home, listeners, now, title } = await start(t, false);
  const before = website.cookies.listenerCount('changed');
  now.on = true;
  home.turned();
  home.turned();
  await settled(50);
  assert.equal(title(), 'My event');
  assert.equal(website.cookies.listenerCount('changed'), before + 1);
  const count = asked.length;
  assert.equal(count, 3);
  now.on = false;
  home.turned();
  assert.equal(now.anew, 1);
  assert.equal(listeners.size, 0);
  assert.equal(website.cookies.listenerCount('changed'), before);
  assert.equal(call('home.state').ok, false);
  signIn('ben');
  home.at('team', true);
  await settled();
  assert.equal(asked.length, count);
});

test('switched off while the sign-in is being checked, it asks nothing any more', async (t) => {
  const { asked, home, now } = await start(t);
  const count = asked.length;
  signIn('ben');
  await settled(20);
  now.on = false;
  home.turned();
  await settled(800);
  assert.equal(asked.length, count);
});

for (const [name, change] of [
  ['this Mac is chosen', { here: true }],
  ['the window closes', { window: false }],
] as const)
  test(`nothing more is sent once ${name}, before or during a round`, async (t) => {
    const { asked, home, now, title } = await start(t, false);
    const { fetch } = website;
    let go = () => {};
    const wait = new Promise<void>((resolve) => (go = resolve));
    website.fetch = async (url) => {
      const answer = await fetch(url);
      await wait;
      return answer;
    };
    // Before the first question goes out.
    now.on = true;
    home.turned();
    Object.assign(now, change);
    await settled(50);
    assert.deepEqual([...asked], []);
    // While it runs.
    Object.assign(now, { here: false, window: true });
    home.at('personal', false);
    home.at('personal', true);
    await settled(50);
    // All three independent reads have started. Leaving prevents any more.
    assert.equal(asked.length, 3);
    for (const endpoint of [
      '/calendar/events',
      '/users/me/tasks',
      '/ai/chats',
    ]) {
      assert.equal(
        asked.filter((url) => url.includes(endpoint)).length,
        1,
        endpoint
      );
    }
    const inFlight = [...asked];
    Object.assign(now, change);
    go();
    await settled(50);
    assert.deepEqual(asked, inFlight);
    assert.equal(title(), null);
  });

for (const [name, end, back] of [
  ['a lock', () => setLocked(true), () => setLocked(false)],
  [
    'this Mac',
    (now: { here: boolean }) => (now.here = true),
    (now: { here: boolean }) => (now.here = false),
  ],
  [
    'a closed window',
    (now: { window: boolean }) => (now.window = false),
    (now: { window: boolean }) => (now.window = true),
  ],
] as const)
  test(`${name} loses no new sign-in, and the late answer is dropped`, async (t) => {
    const { home, now, title } = await start(t, false);
    home.at('personal', false);
    now.on = true;
    home.turned();
    await settled(50);
    const { fetch } = website;
    let go = () => {};
    const wait = new Promise<void>((resolve) => (go = resolve));
    const stops: (AbortSignal | null | undefined)[] = [];
    website.fetch = async (url, init) => {
      stops.push(init?.signal);
      const answer = await fetch(url);
      await wait;
      return answer;
    };
    // So near its end that the answer brings the next one.
    be('anna', 60);
    home.at('personal', true);
    await settled(50);
    assert.equal(stops.length, 1);
    end(now);
    await settled(50);
    assert.equal(stops[0]?.aborted, false);
    go();
    await settled(50);
    assert.equal(stops.length, 1, 'the next question still went out');
    assert.equal(title(), null);
    back(now);
    home.at('personal', false);
    home.at('personal', true);
    await settled(50);
    assert.equal(title(), 'My event');
  });

test('near the end of a sign-in, Home asks only for somebody who comes', async (t) => {
  const { asked, home, title } = await start(t);
  const count = asked.length;
  signIn('anna', 60);
  await settled(300);
  assert.equal(asked.length, count);
  assert.equal(title(), null);
  home.at('personal', false);
  home.at('personal', true);
  await settled(50);
  assert.equal(asked.length, count + 3);
  assert.equal(title(), 'My event');
});

test('out of sight it asks nothing, and once on coming back', async (t) => {
  const { asked, home, now, tell } = await start(t, false);
  home.at('personal', false);
  now.on = true;
  home.turned();
  await settled(50);
  tell();
  assert.deepEqual(asked, []);
  home.at('personal', true);
  home.at('personal', true);
  await settled(50);
  assert.equal(asked.length, 3);
});

test('another workspace shows only its own events', async (t) => {
  const { asked, home, title } = await start(t);
  assert.equal(title(), 'My event');
  home.at('team', true);
  assert.equal(title(), null);
  await settled(50);
  assert.equal(title(), 'Team event');
  assert.equal(asked.filter((path) => path.includes(TEAM.id)).length, 2);
});

for (const [name, end] of [
  ['a lock', () => setLocked(true)],
  ['a change of the sign-in', () => signIn('ben')],
  ['a sign-out', () => signIn(null)],
] as const)
  test(`the page and the memory forget at once after ${name}`, async (t) => {
    const { call, now, title } = await start(t);
    assert.equal(title(), 'My event');
    end();
    assert.ok(now.anew > 0);
    assert.equal(call('home.state').value, null);
  });

test('a workspace counts only once it is sure whose it is', async (t) => {
  const { asked, now, tell, title } = await start(t);
  const count = asked.length;
  now.sure = false;
  signIn('ben');
  await settled();
  assert.equal(title(), null);
  assert.equal(asked.length, count);
  now.sure = true;
  tell();
  await settled(50);
  assert.equal(title(), 'My event');
});

test('with this Mac chosen, or without a window, the account hears nothing', async (t) => {
  for (const change of [{ here: true }, { window: false }]) {
    const { asked, home, now } = await start(t, false);
    Object.assign(now, change, { on: true });
    home.turned();
    await settled(50);
    assert.deepEqual(asked, []);
  }
});

test('a row opens exactly, and an app as it was left', async (t) => {
  const { call, opened } = await start(t);
  const state = call('home.state').value as HomeState;
  assert.equal(state.agenda.status, 'known');
  const key = state.agenda.status === 'known' && state.agenda.rows[0]?.key;
  for (const way of [
    { what: 'event', key },
    { see: 'calendar' },
    { see: 'website' },
  ])
    assert.equal(call('home.open', way).ok, true);
  const site = 'https://tuturuuu.com';
  assert.match(opened[0]?.[0] ?? '', /\/calendar\/personal\?eventId=3333/);
  assert.equal(opened[0]?.[1], true);
  assert.deepEqual(opened.slice(1), [
    [`${site}/calendar/personal?source=sidebar-apps`, false],
    [`${site}/personal?source=sidebar-apps`, false],
  ]);
});
