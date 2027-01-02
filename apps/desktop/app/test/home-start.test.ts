import assert from 'node:assert/strict';
import test from 'node:test';
import type { HomeState } from '../src/shared/home.ts';
import { event } from './this-mac-help.ts';
import {
  account,
  setLocked,
  TEAM,
  website,
  followers,
  settled,
  be,
  signIn,
  start,
} from './home-start-help.ts';

test('with the switch off it asks nothing, follows nobody and answers nothing', async (t) => {
  const before = followers.count();
  const { asked, call, home, listeners, starts } = await start(t, false);
  home.at('personal', true);
  signIn('ben');
  await settled();
  assert.equal(home.isOn(), false);
  assert.deepEqual(asked, []);
  assert.equal(starts(), 0);
  assert.equal(listeners.size, 0);
  assert.equal(followers.count(), before);
  for (const name of home.table.names) assert.equal(call(name).ok, false, name);
});

test('in Dev, Home needs no switch', async (t) => {
  const { home, title } = await start(t, false, undefined, true);
  assert.equal(home.isOn(), true);
  home.turned();
  assert.equal(title(), 'My event');
});

test('the switch turns it on, and off again without anything left', async (t) => {
  const { asked, call, home, listeners, now, title } = await start(t, false);
  const before = followers.count();
  now.on = true;
  home.turned();
  home.turned();
  await settled(50);
  assert.equal(title(), 'My event');
  assert.equal(followers.count(), before + 1);
  const count = asked.length;
  assert.equal(count, 3);
  now.on = false;
  home.turned();
  assert.equal(now.anew, 1);
  assert.equal(listeners.size, 0);
  assert.equal(followers.count(), before);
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
