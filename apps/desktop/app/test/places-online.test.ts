import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  addressOf,
  type AskRoute,
  checkApp,
  type Part,
  type PlaceApp,
  type Route,
} from '../src/main/places/app.ts';
import { inMode, PLACE_APPS } from '../src/main/places/apps/list.ts';
import { tasks } from '../src/main/places/apps/tasks.ts';
import { modesIn } from '../src/shared/places/modes.ts';
import { TooLarge } from '../src/main/account-web.ts';
import { askWebsite, NoWord } from '../src/main/places/ask.ts';
import { placeCallsOf, placesTable } from '../src/main/places/table.ts';
import { aPlace, BEN, SCHOOL, type Site, TEAM } from './places-help.ts';

const ENTRY = '30000000-0000-4000-8000-000000000001';
/** A small app, whose one act does what a test gives it. */
function small(own: {
  add?(ask: AskRoute): Promise<string>;
  added?(): Promise<string | null>;
  load?(ask: AskRoute): Promise<unknown>;
}): PlaceApp {
  const path = '/api/v1/workspaces/:workspace/things' as const;
  return {
    app: 'things',
    routes: {
      all: { method: 'GET', on: 'web', path },
      add: { method: 'POST', on: 'web', path },
    },
    lists: {
      all: {
        given: {},
        async run(ask) {
          await own.load?.(ask);
          return { rows: [], next: null };
        },
      },
    },
    kinds: {
      thing: {
        notices: 'app',
        load: async () => ({ id: ENTRY, fields: { name: 'One' } }),
        ...(own.add && { add: own.add }),
        ...(own.added && { added: own.added }),
      },
    },
  };
}
const SITE: Site = { answer: () => ({ value: {} }), another() {} };
const isCurrent = () => true;
const ADD = { do: 'add', kind: 'thing', fields: { name: 'One' } } as const;

test('no value leads to another address', () => {
  const route: Route = {
    method: 'GET',
    on: 'tasks',
    path: '/api/v1/workspaces/:workspace/tasks/:task',
    parts: { task: 'text' },
    query: { kind: ['a'] },
  };
  const base = `/tasks/api/v1/workspaces/${TEAM}/tasks`;
  assert.equal(addressOf(route, TEAM, { task: 'a' }), `${base}/a`);
  assert.equal(
    addressOf(route, TEAM, { task: '../x?y#z', kind: 'a' }),
    `${base}/..%2Fx%3Fy%23z?kind=a`
  );
  for (const wrong of ['.', '..', '', null, 1])
    assert.throws(() => addressOf(route, TEAM, { task: wrong }));
  assert.throws(() => addressOf(route, TEAM, { task: 'a', kind: 'b' }));
  assert.throws(() => addressOf(route, TEAM, { task: 'a', more: 'b' }));
  assert.throws(() => addressOf(route, `${TEAM}/..`, { task: 'a' }));
});

test('an app can not name a route outside of a workspace', () => {
  const good = small({});
  checkApp(good);
  for (const path of [
    '/api/v1/users/me',
    '/api/v1/workspaces/:workspace/../users',
    '/api/v1/workspaces/:workspace/:thing',
    '/api/v1/workspaces/:workspace/things?all=1',
    '/api/v1/https://x.example/:workspace',
    '/api/workspaces/:workspace/../users',
  ] as const) {
    const all = { method: 'GET', on: 'web', path } as const;
    assert.throws(() => checkApp({ ...good, routes: { all } }), path);
  }
  const path = '/api/workspaces/:workspace/things/:thing' as const;
  const withPart = (thing: Part) =>
    checkApp({
      ...good,
      routes: { all: { method: 'GET', on: 'web', path, parts: { thing } } },
    });
  withPart('id');
  withPart(['a', 'b']);
  // Behind the "?" they may stand, but never in the path itself.
  for (const part of ['text', 'cursor', 'moment', 'count'] as const)
    assert.throws(() => withPart(part), part);
});

test('to look at something never writes', async () => {
  let failed: unknown;
  const app = small({
    load: (ask) => ask('add', {}, {}).catch((error) => void (failed = error)),
  });
  const { online, sent, word } = aPlace(app, SITE);
  await online.list('things', await word(), 'all', {});
  assert.match(String(failed), /never writes/);
  await assert.rejects(online.list('things', await word(), 'none', {}));
  assert.equal(sent.length, 0);
});

test('a second request that writes is refused, and nobody guesses', async () => {
  const app = small({
    async add(ask) {
      await ask('add', {}, {});
      await ask('add', {}, {});
      return ENTRY;
    },
  });
  const { online, word, writes } = aPlace(app, SITE);
  const saved = await online.save('things', await word(), ADD, isCurrent);
  assert.equal(saved.is, 'unknown');
  assert.equal(writes().length, 1);
});

test('an app can say later what became of a new entry', async () => {
  const add = async (ask: AskRoute) => {
    await ask('add', {}, {});
    throw new NoWord('Accepted, and no more');
  };
  for (const [found, is] of [
    [ENTRY, 'saved'],
    [null, 'unknown'],
  ] as const) {
    const app = small({ add, added: async () => found });
    const { online, word, writes } = aPlace(app, SITE);
    const saved = await online.save('things', await word(), ADD, isCurrent);
    assert.equal(saved.is, is);
    assert.equal(writes().length, 1);
  }
});

test('a time counts only if the answer was made just now', async () => {
  const at = '2026-12-30T07:00:00.000Z';
  const date = new Date(at).toUTCString();
  const rules = 'private, no-store';
  for (const [headers, expected] of [
    [{ date, 'cache-control': rules }, Date.parse(at)],
    [{ date, 'cache-control': rules, age: '0' }, null],
    [{ date, 'cache-control': 'private' }, null],
    [{ date }, null],
    [{ 'cache-control': rules }, null],
  ] as const) {
    let got: unknown;
    const app = small({
      load: async (ask) => void (got = (await ask.dated('all')).at),
    });
    const { online, state, word } = aPlace(app, SITE);
    state.headers = headers as unknown as Record<string, string>;
    await online.list('things', await word(), 'all', {});
    assert.equal(got, expected);
  }
  let failed: unknown;
  const app = small({
    async add(ask) {
      await ask.dated('add').catch((error) => void (failed = error));
      return ENTRY;
    },
  });
  const { online, word, writes } = aPlace(app, SITE);
  await online.save('things', await word(), ADD, isCurrent);
  assert.match(String(failed), /writes/);
  assert.equal(writes().length, 0);
});

test('a page hears where it is, and can not choose it', async () => {
  const { change, online, state, word } = aPlace(small({}), SITE);
  assert.deepEqual(await online.here(), {
    is: 'here',
    value: {
      ...{ word: await word(), is: 'workspace', name: 'Team' },
      isPersonal: true,
    },
  });
  state.here = SCHOOL;
  const school = await online.here();
  assert.equal(school.is === 'here' && school.value.name, 'School');
  assert.ok(school.is === 'here' && !('isPersonal' in school.value));
  state.here = 'personal';
  const personal = await online.here();
  assert.equal(personal.is === 'here' && personal.value.name, 'Team');
  change(BEN);
  assert.deepEqual(await online.here(), { is: 'closed', why: 'no-access' });
  state.here = null;
  const here = await online.here();
  assert.equal(here.is === 'here' && here.value.is, 'mac');
});

test('a call takes exactly its values, and tells nothing of a fault', async () => {
  const app = small({ load: () => Promise.reject(new Error(TEAM)) });
  const { online, state, word } = aPlace(app, SITE);
  const opened: string[] = [];
  const { names, afterClick, run } = placesTable(online, [app], (one) => {
    opened.push(one);
    return opened.length === 1;
  });
  assert.deepEqual(names, placeCallsOf('things'));
  const clicks = ['at.things.tryAgain', 'at.things.website'];
  assert.deepEqual(afterClick, clicks);
  const page = {} as Parameters<typeof run>[3];
  const call = (name: string, value: unknown) =>
    run(`at.things.${name}`, value, isCurrent, page);
  assert.deepEqual(await call('website', {}), { ok: true, value: null });
  assert.deepEqual(await call('website', {}), { ok: false, why: 'failed' });
  assert.deepEqual(opened, ['things', 'things']);
  const place = await word();
  for (const [name, value] of [
    ['places', { more: 1 }],
    ['list', { place, name: 'all' }],
    ['list', { place, name: 'all', given: { path: '/api' } }],
    ['list', { place, name: 'toString', given: {} }],
    ['read', { place, kind: 'constructor', id: ENTRY }],
    ['read', { place, kind: 'thing', id: '../x' }],
    ['save', { place, change: { do: 'add', kind: 'thing' } }],
    ['save', { place, change: { do: 'drop', kind: 'thing' } }],
    [
      'save',
      { place, change: { do: 'add', kind: 'thing', fields: { name: {} } } },
    ],
  ] as const) {
    const answer = await call(name, value);
    assert.equal(!answer.ok && answer.why, 'not-allowed', name);
  }
  assert.deepEqual(await call('list', { place, name: 'all', given: {} }), {
    ok: true,
    value: { is: 'closed', why: 'failed' },
  });
  const other = await run('at.tasks.places', {}, isCurrent, page);
  assert.deepEqual(other, { ok: false, why: 'not-allowed' });
  state.isOffline = true;
  assert.deepEqual(await call('places', {}), {
    ok: true,
    value: { is: 'closed', why: 'offline' },
  });
});

test('an answer that is too large is no missing connection', async () => {
  const path = '/api/v1/workspaces/:workspace/things' as const;
  const large = new Uint8Array(9 * 1_024 * 1_024);
  const fetch = async () => new Response(large);
  const asked = (method: 'GET' | 'DELETE') => {
    const route: Route = { method, on: 'web', path };
    const { signal } = new AbortController();
    const signIn = { token: 'x', fetch: fetch as never };
    return askWebsite(signIn, route, TEAM, {}, undefined, signal);
  };
  await assert.rejects(asked('GET'), TooLarge);
  // It may be done over there, so nobody may say that it failed.
  await assert.rejects(asked('DELETE'), NoWord);
});

test('whoever waits for news hears of a change', async () => {
  const { change, online } = aPlace(small({}), SITE);
  const first = await online.after(null);
  const waits = online.after(first);
  change(BEN);
  assert.notEqual(await waits, first);
});

test('every app in the list fits, and none that only reads can save', () => {
  for (const app of PLACE_APPS) checkApp(app);
  const read = PLACE_APPS.map(({ app }) => [app, 'read'] as const);
  const apps = inMode(PLACE_APPS, Object.fromEntries(read));
  assert.equal(apps.length, PLACE_APPS.length);
  for (const app of apps) {
    for (const { method } of Object.values(app.routes))
      assert.equal(method, 'GET', app.app);
    for (const kind of Object.values(app.kinds))
      for (const act of ['add', 'change', 'remove', 'bringBack'] as const)
        assert.equal(kind[act], undefined);
  }
  // Two locks, one behind the other. Each of them needs a yes of its own.
  const main = readFileSync(
    new URL('../src/main/main.ts', import.meta.url),
    'utf8'
  );
  assert.match(main, /startPlaces\(\{ maySave: \(\) => false,/);
  const names: string[] = PLACE_APPS.map(({ app }) => app);
  for (const app of Object.keys(modesIn('dev')))
    assert.ok(names.includes(app), app);
});

test('an app that only reads knows no route that writes', async () => {
  assert.deepEqual(inMode([tasks], { tasks: 'off' }), []);
  assert.deepEqual(inMode([tasks], {}), []);
  assert.deepEqual(inMode([tasks], { tasks: 'save' }), [tasks]);
  const [app] = inMode([tasks], { tasks: 'read' });
  assert.ok(app);
  assert.deepEqual(Object.keys(app.routes), [
    'fleetActivity',
    'boards',
    'page',
    'task',
  ]);
  assert.equal(app.routes.fleetActivity?.method, 'GET');
  const { online, sent, word } = aPlace(app, SITE);
  const place = await word();
  assert.deepEqual(await online.state('tasks', place), {
    ...{ is: 'read-only', why: 'not-yet' },
  });
  const change = { do: 'bringBack', kind: 'task', id: ENTRY } as const;
  const saved = await online.save('tasks', place, change, isCurrent);
  assert.equal(saved.is, 'not-saved');
  assert.equal(sent.length, 0);
});
