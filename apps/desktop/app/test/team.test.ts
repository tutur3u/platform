import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import test from 'node:test';
import { accountWeb, pageGone, pageSeen } from '../src/main/account-renewal.ts';
import { setLocked } from '../src/main/lock/state.ts';
import { deployments } from '../src/main/team/deployments.ts';
import type { TeamScreen } from '../src/main/team/screen.ts';
import { activeStore } from './account-store.ts';
import { FIRST, feed, json, LATER, NO, row, soon, start } from './team-help.ts';

const FEED = 'https://tuturuuu.com/admin/api/v1/infrastructure/deployment-feed';

test('with the switch off, nothing at all is asked', async (t) => {
  const { asked, ask, path } = start(t);
  assert.deepEqual(await ask('apps.team'), { ok: true, value: [] });
  const no = { ok: true, value: { state: 'no' } };
  assert.deepEqual(await ask('team.menu'), no);
  assert.deepEqual(await ask('team.deployments', FIRST), no);
  assert.deepEqual(await ask('labs.team'), {
    ok: true,
    value: { signedIn: true, on: false, said: null },
  });
  assert.deepEqual(await ask('apps.openTeam', { screen: 'deployments' }), NO);
  assert.equal(asked.length, 0);
  assert.equal(existsSync(path), false);
});

test('turning it on asks once for one row, and a yes shows the screen', async (t) => {
  const { asked, ask, path, now } = start(t);
  assert.deepEqual(await ask('labs.setTeam', { on: true }), {
    ok: true,
    value: { signedIn: true, on: true, said: null },
  });
  assert.equal(asked.length, 1);
  const [{ url, init } = assert.fail()] = asked;
  assert.equal(url.href, `${FEED}?limit=1`);
  assert.equal(init.method, 'GET');
  assert.equal(init.redirect, 'error');
  assert.equal(init.cache, 'no-store');
  assert.equal(init.body, undefined);
  assert.deepEqual(init.headers, { accept: 'application/json' });
  for (let time = 0; time < 2; time += 1)
    assert.deepEqual(await ask('apps.team'), {
      ok: true,
      value: ['deployments'],
    });
  assert.deepEqual(await ask('team.menu'), {
    ok: true,
    value: { state: 'shown', value: ['deployments'] },
  });
  assert.equal(asked.length, 1);
  assert.deepEqual(await ask('apps.openTeam', { screen: 'deployments' }), {
    ok: true,
    value: null,
  });
  assert.deepEqual(now.opened, ['deployments']);
  // The file has a one-way mark and the choice, and nothing of the answer.
  const saved = readFileSync(path, 'utf8');
  assert.deepEqual(Object.keys(JSON.parse(saved)), ['owner', 'answer']);
  assert.match(JSON.parse(saved).owner, /^[0-9a-f]{64}$/);
  assert.equal(JSON.parse(saved).answer, true);
  assert.doesNotMatch(saved, /anna|example|deploy/i);
  assert.equal(statSync(path).mode & 0o777, 0o600);
});

test('it stays on for this account after a restart, and asks once per start', async (t) => {
  const { asked, ask, make } = start(t);
  await ask('labs.setTeam', { on: true });
  const again = make();
  t.after(() => again.close());
  again.belongsTo('anna');
  assert.equal(again.isOn, true);
  const both = await Promise.all([again.screens(), again.screens()]);
  assert.deepEqual(both, [['deployments'], ['deployments']]);
  assert.equal(asked.length, 2);
  // Somebody else starts without it, and it is gone for the first one too.
  again.belongsTo('ben');
  assert.equal(again.isOn, false);
  again.belongsTo('anna');
  assert.equal(again.isOn, false);
});

test('each further screen needs its own yes, and a no for it takes only that one', async (t) => {
  const { asked, make, now } = start(t);
  const seen: string[] = [];
  const other = (name: string): TeamScreen => ({
    ...deployments,
    // The test has no second address, so it only counts what is added.
    first: { limit: '1', name },
    isAnswer: () => seen.push(name) > 0,
  });
  now.answer = () =>
    asked.at(-1)?.url.searchParams.get('name') === 'two'
      ? json({}, 403)
      : json(feed());
  const team = make([deployments, other('two'), other('three')]);
  t.after(() => team.close());
  team.belongsTo('anna');
  await team.turn(true);
  await soon();
  await soon();
  assert.equal(asked.length, 3);
  assert.deepEqual(seen, ['three']);
  assert.equal(team.isOn, true);
  assert.deepEqual(team.menu, ['deployments']);
});

test('only a 403 is a no: the switch goes off and nothing is asked again', async (t) => {
  const { asked, ask, now } = start(t);
  now.answer = () => json({ error: 'SECRET' }, 403);
  const answer = await ask('labs.setTeam', { on: true });
  const off = { signedIn: true, on: false, said: 'no' };
  assert.deepEqual(answer, { ok: true, value: off });
  assert.deepEqual(await ask('apps.team'), { ok: true, value: [] });
  assert.equal(asked.length, 1);
});

test('whatever is neither a yes nor a no shows nothing and leaves the switch on', async (t) => {
  const bad: [string, () => Response | Promise<Response>][] = [
    ['500', () => json({ error: 'SECRET' }, 500)],
    ['500 with a whole list', () => json(feed(), 500)],
    ['206 with a whole list', () => json(feed(), 206)],
    ['401', () => json({}, 401)],
    ['404', () => json({}, 404)],
    ['429', () => json({}, 429)],
    ['a sign-in page', () => new Response('<p>', { status: 200 })],
    ['no JSON', () => new Response('{', json({}))],
    ['another shape', () => json({ rows: 'none' })],
    ['a list', () => json([])],
    ['too large', () => json({ ...feed(), more: 'x'.repeat(300_000) })],
    ['a redirect or no network', () => Promise.reject(new TypeError('SECRET'))],
  ];
  for (const [what, answer] of bad) {
    const { asked, ask, now } = start(t);
    now.answer = answer;
    const said = { signedIn: true, on: true, said: 'later' };
    const turned = await ask('labs.setTeam', { on: true });
    assert.deepEqual(turned, { ok: true, value: said }, what);
    assert.deepEqual(await ask('apps.team'), { ok: true, value: [] }, what);
    // The page says that too, and not that this account has no access.
    assert.deepEqual(await ask('team.menu'), LATER, what);
    assert.equal(asked.length, 1, what);
    // Opening Apps asks again, but not before five minutes have gone by.
    now.clock += 5 * 60_000;
    now.answer = () => json(feed());
    const later = { ok: true, value: ['deployments'] };
    assert.deepEqual(await ask('apps.team'), later, what);
    assert.equal(asked.length, 2, what);
  }
});

test('a lock ends all of it, and a late answer is dropped', async (t) => {
  const { ask, asked, now, team } = start(t);
  await ask('labs.setTeam', { on: true });
  let give: (answer: Response) => void = () => {};
  now.answer = () => new Promise((resolve) => (give = resolve));
  const waiting = ask('team.deployments', FIRST);
  await soon();
  assert.equal(asked.length, 2);
  const left = now.left;
  setLocked(true);
  assert.equal(now.left, left + 1);
  assert.deepEqual(team.menu, []);
  give(json(feed()));
  assert.deepEqual(await waiting, LATER);
  assert.deepEqual(await ask('apps.team'), { ok: true, value: [] });
  assert.equal(asked.length, 2);
  setLocked(false);
  assert.deepEqual(team.menu, []);
  now.answer = () => json(feed());
  assert.deepEqual(await team.screens(), ['deployments']);
});

test('a request on its way is not stopped, and the next one waits for its end', async (t) => {
  for (const what of ['locked', 'switched off', 'somebody else'] as const) {
    const { ask, asked, now, team } = start(t);
    await ask('labs.setTeam', { on: true });
    let give: (answer: Response) => void = () => {};
    now.answer = () => new Promise((resolve) => (give = resolve));
    const waiting = ask('team.deployments', FIRST);
    await soon();
    assert.equal(asked.length, 2);
    if (what === 'locked') {
      setLocked(true);
      setLocked(false);
    } else if (what === 'switched off') {
      await ask('labs.setTeam', { on: false });
    } else {
      now.person = 'ben';
      team.belongsTo('ben');
    }
    now.answer = () => json(feed());
    const next = ask('labs.setTeam', { on: true });
    await soon();
    // Its answer may bring the next sign-in.
    assert.equal(asked[1]?.init.signal?.aborted, false, what);
    assert.equal(asked.length, 2, what);
    assert.deepEqual(team.menu, [], what);
    give(json(feed()));
    assert.deepEqual(await waiting, LATER, what);
    assert.equal((await next).ok, true);
    assert.equal(asked.length, 3, what);
    assert.deepEqual(team.menu, ['deployments'], what);
  }
});

test('a request that waits for the sign-in goes for this person, or not at all', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const HOUR = 3_600_000;
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const cookie = (person: string, forMs: number) => {
    const exp = (Date.now() + forMs) / 1_000;
    const claims = { sub: person, session_id: person, exp };
    const token = `x.${part(claims)}.x`;
    return [
      {
        name: 'sb-test-auth-token',
        value: `base64-${part({ access_token: token })}`,
      },
    ];
  };
  // A page that somebody sees may renew the sign-in, so the request waits.
  const key = {};
  const page = { store: key };
  pageSeen(page, true);
  t.after(() => pageGone(page));
  for (const [what, during, sent] of [
    ['renewed', 'anna', 1],
    ['somebody else', 'ben', 0],
    ['locked', 'anna', 0],
    ['switched off', 'anna', 0],
  ] as const) {
    const { make } = start(t);
    let cookies = cookie('anna', 60_000);
    const gone: string[] = [];
    const site = {
      cookies: { get: async () => cookies },
      fetch: async (url: string) => {
        gone.push(url);
        return json(feed());
      },
    };
    const team = make(
      [deployments],
      accountWeb(activeStore(site, key), () => false)
    );
    t.after(() => team.close());
    team.belongsTo('anna');
    const turned = team.turn(true);
    await soon();
    assert.deepEqual(gone, [], what);
    if (what === 'locked') setLocked(true);
    if (what === 'switched off') await team.turn(false);
    cookies = cookie(during, HOUR);
    t.mock.timers.tick(500);
    await soon();
    await turned;
    assert.equal(gone.length, sent, what);
    assert.deepEqual(team.menu, sent ? ['deployments'] : [], what);
    setLocked(false);
  }
});

test('another person, or nobody, gets nothing of it', async (t) => {
  for (const next of ['ben', null]) {
    const { ask, asked, now, team } = start(t);
    await ask('labs.setTeam', { on: true });
    let give: (answer: Response) => void = () => {};
    now.answer = () => new Promise((resolve) => (give = resolve));
    const waiting = ask('team.deployments', FIRST);
    await soon();
    // The sign-in has changed, and the app hears of it a little later.
    now.person = next;
    give(json(feed()));
    assert.deepEqual(await waiting, LATER);
    const left = now.left;
    team.belongsTo(next);
    assert.equal(now.left, left + 1);
    assert.deepEqual(await ask('apps.team'), { ok: true, value: [] });
    assert.equal(asked.length, 2);
    if (next === null)
      assert.deepEqual(await ask('labs.setTeam', { on: true }), NO);
  }
});

test('offline, or on this Mac by choice, nothing is asked or shown', async (t) => {
  const { ask, asked, now } = start(t);
  await ask('labs.setTeam', { on: true });
  now.isOffline = true;
  assert.deepEqual(await ask('apps.team'), { ok: true, value: [] });
  // The account may well have access, so nothing says that it hasn't.
  assert.deepEqual(await ask('team.menu'), LATER);
  assert.deepEqual(await ask('team.deployments', FIRST), LATER);
  assert.equal(asked.length, 1);
});

test('going offline, or to this Mac, ends all of it', async (t) => {
  const { ask, asked, now, team, list } = start(t);
  await ask('labs.setTeam', { on: true });
  now.answer = () => json(feed([row()], { nextCursor: 'mark-1' }));
  await list();
  let give: (answer: Response) => void = () => {};
  now.answer = () => new Promise((resolve) => (give = resolve));
  const waiting = ask('team.deployments', { ...FIRST, go: 'next' });
  await soon();
  assert.equal(asked.length, 3);
  const { left, changes } = now;
  now.isOffline = true;
  team.placeChanged();
  assert.deepEqual([now.left, now.changes], [left + 1, changes + 1]);
  // Its answer may bring the next sign-in, so it is not stopped.
  assert.equal(asked[2]?.init.signal?.aborted, false);
  // Back before the answer is there: it still belongs to the round before.
  now.isOffline = false;
  team.placeChanged();
  assert.equal(now.left, left + 1);
  assert.deepEqual(team.menu, []);
  give(json(feed()));
  assert.deepEqual(await waiting, LATER);
  assert.deepEqual(team.menu, []);
  // The marks are gone as well, and coming back has asked for nothing.
  assert.deepEqual(await ask('team.deployments', { ...FIRST, go: 'next' }), NO);
  assert.equal(asked.length, 3);
  assert.equal(team.isOn, true);
  now.answer = () => json(feed());
  assert.deepEqual(await team.screens(), ['deployments']);
  assert.equal(asked.length, 4);
});

test('a right that is taken away ends the screen with the next question', async (t) => {
  const { ask, now, show } = start(t);
  await ask('labs.setTeam', { on: true });
  assert.equal((await show()).state, 'shown');
  now.answer = () => json({}, 403);
  assert.deepEqual(await show(), { state: 'no' });
  assert.deepEqual(await ask('team.menu'), {
    ok: true,
    value: { state: 'no' },
  });
  assert.deepEqual(await ask('labs.team'), {
    ok: true,
    value: { signedIn: true, on: false, said: 'no' },
  });
});

test('nobody turns it on or opens it without a click', async (t) => {
  const { ask, asked, now } = start(t);
  now.clicked = false;
  const failed = { ok: false, why: 'failed' };
  assert.deepEqual(await ask('labs.setTeam', { on: true }), failed);
  assert.deepEqual(
    await ask('apps.openTeam', { screen: 'deployments' }),
    failed
  );
  assert.equal(asked.length, 0);
});
