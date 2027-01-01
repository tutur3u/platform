import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setLocked } from '../src/main/lock/state.ts';
import { inMode } from '../src/main/places/apps/list.ts';
import { tasks } from '../src/main/places/apps/tasks.ts';
import {
  COPY_LASTS_MS,
  keyFrom,
  LastCopy,
  opened,
} from '../src/main/places/last-copy.ts';
import { LastReads } from '../src/main/places/last-reads.ts';
import { session } from './fake-electron.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { account } = await import('../src/main/active-account.ts');
const { startPlaces } = await import('../src/main/places/start.ts');
const { SESSION_PARTITION } = await import('../src/main/config.ts');

const TEAM = '11111111-1111-4111-8111-111111111111';
const SCHOOL = '11111111-1111-4111-8111-222222222222';
const BOARD = '22222222-2222-4222-8222-222222222222';
const LIST = '33333333-3333-4333-8333-333333333333';
const TASK = '44444444-4444-4444-8444-444444444444';
const rest = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));
/** The app has believed a change of the cookie, also a sign-out. */
const believed = () => rest(800);

async function aFolder(t: TestContext) {
  const outside = await mkdtemp(join(tmpdir(), 'last-reads-'));
  /** Whatever still writes there ends before the folder goes. */
  const ends: (() => Promise<void>)[] = [];
  t.after(async () => {
    for (const end of ends) await end();
    await rm(outside, { recursive: true, force: true });
  });
  return { outside, folder: join(outside, 'Last Reads'), ends };
}
const filesIn = (folder: string) =>
  existsSync(folder) ? readdirSync(folder) : [];
const quick = { exclude: async () => {}, wait: 1 };

const website = session.fromPartition(SESSION_PARTITION) as unknown as {
  fetch(url: string, init?: RequestInit): Promise<Response>;
  getStoragePath(): string;
  cookies: {
    value: string;
    emit(name: string, event: object, cookie: object): void;
    get(filter: { name?: string }): Promise<{ name: string; value: string }[]>;
    set(cookie: { name: string; value: string }): Promise<void>;
    remove(url: string, name: string): Promise<void>;
    flushStore(): Promise<void>;
  };
};

const { cookies } = website;

const signInOnly = cookies.get.bind(cookies);

/** The key of the copy, as the cookies of the account have it. */
let kept = '';
cookies.get = async (filter) => {
  if (filter.name !== 'last-reads') return signInOnly(filter);
  return kept ? [{ name: 'last-reads', value: kept }] : [];
};
cookies.set = async ({ value }) => void (kept = value);
cookies.remove = async () => void (kept = '');
cookies.flushStore = async () => {};

function signIn(person: string | null) {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const exp = Date.now() / 1000 + 3 * 3600;
  const claims = { sub: person, session_id: person, aal: 'aal1', exp };
  const token = `x.${part(claims)}.x`;
  cookies.value =
    person === null ? '' : `base64-${part({ access_token: token })}`;
  cookies.emit('changed', {}, { name: 'sb-test-auth-token' });
}

/** The real start, twice, with one folder and one made-up website. */
async function aMac(t: TestContext) {
  const { outside, folder, ends } = await aFolder(t);
  await writeFile(join(outside, 'Cookies'), 'copy.invalid v10 closed');
  website.getStoragePath = () => outside;
  kept = '';
  const state = {
    status: 200,
    teams: [TEAM, SCHOOL],
    hold: null as Promise<void> | null,
  };
  website.fetch = async (url) => {
    const { pathname } = new URL(url);
    await state.hold;
    if (pathname === '/api/v1/workspaces')
      return Response.json(
        state.teams.map((id) => ({
          ...{ id, name: id === TEAM ? 'Team' : 'School' },
          personal: id === TEAM,
        }))
      );
    const { status } = state;
    if (status !== 200) return Response.json({}, { status });
    if (pathname.endsWith('/tasks'))
      return Response.json({
        tasks: [
          {
            ...{ id: TASK, name: 'Water the plants', board_id: BOARD },
            ...{ description: 'A long text', list_id: LIST },
          },
        ],
      });
    const name = pathname.includes(SCHOOL) ? 'Of the school' : 'Of the team';
    return Response.json({ boards: [{ id: BOARD, name, task_lists: [] }] });
  };
  signIn('anna');
  t.after(() => {
    setLocked(false);
    account.use(SESSION_PARTITION);
  });
  const start = async () => {
    const copy = new LastCopy(folder, quick);
    const window = {
      openAt() {},
      window: {
        isDestroyed: () => false,
        isMinimized: () => false,
        isVisible: () => true,
      },
    };
    const places = startPlaces(
      { maySave: () => false, now: () => ({ window, pages: null }), copy },
      inMode([tasks], { tasks: 'read' })
    );
    ends.push(async () => {
      places.close();
      await copy.drop();
    });
    await rest();
    const { online } = places;
    const word = async (name = 'Team') => {
      const all = await online.places();
      const found = all.is === 'here' ? all.value : [];
      return found.find((one) => one.name === name)?.word ?? '';
    };
    const boards = (at: string) => online.list('tasks', at, 'boards', {});
    const before = async (at: string, list = 'boards', given = {}) =>
      JSON.stringify(await online.before('tasks', at, { list, given }));
    return { ...{ places, online, word, boards, before }, end: places.close };
  };
  /** What stands in the file now. */
  const inside = (person = 'anna'): string => {
    const key = keyFrom(kept);
    const [name] = filesIn(folder);
    if (!key || !name) return 'nothing';
    const file = readFileSync(join(folder, name));
    return JSON.stringify(opened(key, person, file));
  };
  return { folder, state, start, inside };
}

test('of all apps, only lists of Tasks and Calendar are for the disk', async () => {
  const reads = new LastReads();
  const { signal } = new AbortController();
  const value = { rows: [], next: null };
  const apps = ['tasks', 'calendar', 'finance', 'notes', 'contacts', 'mail'];
  const lists = ['boards', 'lists', 'some', 'tasks', 'events', 'transactions'];
  for (const app of apps)
    for (const list of lists)
      await reads.read(
        { app, word: 'w', person: 'anna' },
        signal,
        { list, given: {} },
        async () => ({ is: 'here', value })
      );
  const copied = reads.copied('anna').map(({ app, question }) => {
    assert.ok('list' in question);
    return `${app} ${question.list}`;
  });
  assert.deepEqual(copied.sort(), [
    'calendar events',
    'tasks boards',
    'tasks lists',
    'tasks some',
  ]);
});

test('after a restart the last lists are there before the website answers', async (t) => {
  const { inside, start, state } = await aMac(t);
  const first = await start();
  const at = await first.word();
  await first.boards(at);
  const some = { board: BOARD, part: 'open', from: 0 };
  await first.online.list('tasks', at, 'some', some);
  await rest();
  assert.match(inside(), /Water the plants/);
  assert.doesNotMatch(inside(), /A long text/);
  first.end();
  // The website says nothing at all from now on.
  const { promise, resolve } = Promise.withResolvers<void>();
  state.hold = promise;
  const second = await start();
  second.places.at('personal');
  const here = await second.online.here();
  assert.equal(here.is === 'here' && here.value.word, at);
  assert.match(await second.before(at), /Of the team/);
  assert.match(await second.before(at, 'some', some), /Water the plants/);
  // The names end seven days after the website said them last.
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + COPY_LASTS_MS + 1_000);
  let isThere = false;
  const late = second.online.here().then(() => {
    isThere = true;
  });
  await rest();
  assert.equal(isThere, false);
  resolve();
  await late;
});

test('a sign-out deletes the copy and its key', async (t) => {
  const { folder, inside, start } = await aMac(t);
  const { boards, word } = await start();
  await boards(await word());
  await rest();
  assert.match(inside(), /Of the team/);
  signIn(null);
  await believed();
  assert.deepEqual(filesIn(folder), []);
  assert.equal(kept, '');
});

test('an answer after a lock is not written, and the older copy stays', async (t) => {
  const { inside, start, state } = await aMac(t);
  const { before, boards, word } = await start();
  const at = await word();
  const school = await word('School');
  await boards(at);
  await rest();
  const { promise, resolve } = Promise.withResolvers<void>();
  state.hold = promise;
  const late = boards(school);
  await rest();
  setLocked(true);
  assert.equal(await before(at), 'null');
  resolve();
  await late;
  await rest();
  assert.match(inside(), /Of the team/);
  assert.doesNotMatch(inside(), /Of the school/);
  setLocked(false);
  assert.match(await before(at), /Of the team/);
});

test('an answer for the account before is not written', async (t) => {
  const { inside, start, state } = await aMac(t);
  const { boards, word } = await start();
  const school = await word('School');
  await boards(await word());
  await rest();
  const { promise, resolve } = Promise.withResolvers<void>();
  state.hold = promise;
  const late = boards(school);
  await rest();
  account.use('persist:ben');
  resolve();
  assert.notEqual((await late).is, 'here');
  await rest();
  assert.match(inside(), /Of the team/);
  assert.doesNotMatch(inside(), /Of the school/);
});

test('somebody else in the same store finds nothing of the one before', async (t) => {
  const { folder, start } = await aMac(t);
  const { before, boards, word } = await start();
  const at = await word();
  await boards(at);
  await rest();
  assert.equal(filesIn(folder).length, 1);
  signIn('ben');
  await believed();
  assert.equal(await before(at), 'null');
  assert.deepEqual(filesIn(folder), []);
});

test('a refusal specific to Fleet Activity preserves the account and saved task lists', async (t) => {
  const { inside, start, state } = await aMac(t);
  const { before, boards, word, online } = await start();
  const at = await word();
  await boards(at);
  await rest();
  assert.match(inside(), /Of the team/);
  for (const status of [401, 403]) {
    state.status = status;
    const result = await online.list('tasks', at, 'fleetActivity', {});
    assert.equal(result.is, 'here');
    assert.equal(result.value.rows[0]?.fields.reason, 'access');
    await rest();
    assert.match(await before(at), /Of the team/);
    assert.match(inside(), /Of the team/);
    assert.equal(await before(at, 'fleetActivity'), 'null');
  }
});

test('a 401 deletes the whole copy', async (t) => {
  const { folder, inside, start, state } = await aMac(t);
  const { before, boards, word } = await start();
  const at = await word();
  await boards(at);
  await rest();
  assert.match(inside(), /Of the team/);
  state.status = 401;
  await boards(await word('School'));
  await rest();
  assert.deepEqual(filesIn(folder), []);
  assert.equal(await before(at), 'null');
});

test('after a 401, the names of the workspaces are gone as well', async (t) => {
  const { start, state } = await aMac(t);
  const { boards, online, word } = await start();
  const at = await word();
  state.status = 401;
  await boards(at);
  const { promise, resolve } = Promise.withResolvers<void>();
  state.hold = promise;
  let isThere = false;
  const late = online.places().then(() => {
    isThere = true;
  });
  await rest();
  assert.equal(isThere, false);
  resolve();
  await late;
});

test('an app that stays open shows nothing after seven days either', async (t) => {
  const { start, state } = await aMac(t);
  const { before, boards, online, word } = await start();
  const at = await word();
  await boards(at);
  const now = Date.now();
  // The names are new, but the list is too old.
  t.mock.method(Date, 'now', () => now + COPY_LASTS_MS - 60_000);
  assert.match(await before(at), /Of the team/);
  await online.places();
  await rest();
  t.mock.method(Date, 'now', () => now + COPY_LASTS_MS + 60_000);
  assert.equal(await before(at), 'null');
  // The list is new, but nobody has named the workspaces for too long.
  signIn('anna');
  await believed();
  await boards(at);
  assert.match(await before(at), /Of the team/);
  const { promise, resolve } = Promise.withResolvers<void>();
  state.hold = promise;
  t.mock.method(Date, 'now', () => now + 2 * COPY_LASTS_MS);
  assert.equal(await before(at), 'null');
  resolve();
});

test('once it is closed, an answer that comes late writes nothing', async (t) => {
  const { folder, inside, start, state } = await aMac(t);
  const { boards, end, online, word } = await start();
  await boards(await word());
  await rest();
  const before = inside();
  assert.match(before, /Of the team/);
  const { promise, resolve } = Promise.withResolvers<void>();
  state.hold = promise;
  const now = Date.now();
  // Old enough to ask for the names again, and nobody waits for that answer.
  t.mock.method(Date, 'now', () => now + 10 * 60_000);
  await online.places();
  end();
  resolve();
  await rest();
  assert.equal(filesIn(folder).length, 1);
  assert.equal(inside(), before);
});

test('what may not stay is gone at once, also if the app is closed then', async (t) => {
  const { folder, start, state } = await aMac(t);
  const first = await start();
  const at = await first.word();
  await first.boards(at);
  await rest();
  assert.equal(filesIn(folder).length, 1);
  state.status = 403;
  await first.boards(at);
  first.end();
  const { promise, resolve } = Promise.withResolvers<void>();
  state.hold = promise;
  const second = await start();
  assert.equal(await second.before(at), 'null');
  assert.deepEqual(filesIn(folder), []);
  resolve();
});

for (const status of [403, 404])
  test(`after a ${status}, only the other workspaces stay in the copy`, async (t) => {
    const { inside, start, state } = await aMac(t);
    const { boards, online, word } = await start();
    const at = await word();
    await boards(at);
    await boards(await word('School'));
    await rest();
    assert.match(inside(), /Of the team/);
    state.status = status;
    await online.list('tasks', at, 'lists', { board: null });
    await rest();
    assert.doesNotMatch(inside(), /Of the team/);
    assert.match(inside(), /Of the school/);
  });

test('the file loses a workspace that was no longer named before it was read', async (t) => {
  const { folder, inside, start, state } = await aMac(t);
  const { boards, online, places, word } = await start();
  const school = await word('School');
  await boards(await word());
  await boards(school);
  await rest();
  setLocked(true);
  setLocked(false);
  // The names come while the copy isn't open again yet.
  state.teams = [TEAM];
  const kept = readFileSync(join(folder, filesIn(folder)[0] ?? ''));
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 6 * 60_000);
  await online.places();
  await rest();
  assert.doesNotMatch(inside(), /Of the school/);
  assert.match(inside(), /Of the team/);
  // The older file is there once more, as if nothing had been written since.
  await new Promise((go) => setTimeout(go, 20));
  setLocked(true);
  await writeFile(join(folder, filesIn(folder)[0] ?? ''), kept);
  setLocked(false);
  await online.places();
  places.close();
  await rest();
  assert.doesNotMatch(inside(), /Of the school/);
});

test('a workspace that the website no longer names goes from the copy', async (t) => {
  const { inside, start, state } = await aMac(t);
  const first = await start();
  const school = await first.word('School');
  await first.boards(await first.word());
  await first.boards(school);
  await rest();
  assert.match(inside(), /Of the school/);
  first.end();
  state.teams = [TEAM];
  const { before, online } = await start();
  await online.places();
  await rest();
  assert.equal(await before(school), 'null');
  assert.doesNotMatch(inside(), /Of the school/);
  assert.match(inside(), /Of the team/);
});
