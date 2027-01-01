import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test, { type TestContext } from 'node:test';
import { accountPages } from '../src/main/account-pages.ts';
import { inMode } from '../src/main/places/apps/list.ts';
import { tasks } from '../src/main/places/apps/tasks.ts';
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

const WORKSPACE = '11111111-1111-4111-8111-111111111111';
const TEAM = '11111111-1111-4111-8111-222222222222';
const BOARD = '22222222-2222-4222-8222-222222222222';
const HOUR = 3600;
/** The website answers with the next sign-in then. */
const NEAR_END = 60;
/** Too short for a question that goes with the token alone. */
const ENDING = 20;
const LIST = '/api/v1/workspaces';
const website = session.fromPartition(SESSION_PARTITION) as unknown as {
  fetch(url: string, init?: RequestInit): Promise<Response>;
  cookies: {
    value: string;
    emit(name: string, event: object, cookie: object): void;
  };
};
const rest = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));
/** The app has believed a change of the cookie, also a sign-out. */
const believed = () => rest(750);

function cookieOf(person: string, seconds: number): string {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const exp = Date.now() / 1000 + seconds;
  const claims = { sub: person, session_id: person, aal: 'aal1', exp };
  return `base64-${part({ access_token: `x.${part(claims)}.x` })}`;
}
const personOf = (token: string): string =>
  JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString())
    .sub;
/** The cookie alone, as before the app starts or while nobody looks. */
const be = (person: string | null, seconds = HOUR) => {
  website.cookies.value = person === null ? '' : cookieOf(person, seconds);
};
const signIn = (person: string | null, seconds = HOUR) => {
  be(person, seconds);
  website.cookies.emit('changed', {}, { name: 'sb-test-auth-token' });
};

/** The real start, with the real sign-in, and a made-up website behind it. */
async function start(
  t: TestContext,
  seconds = HOUR,
  mode: 'read' | 'save' = 'read'
) {
  const state = {
    isVisible: true,
    /** What the list of the workspaces answers. */
    status: 200,
    /** What everything in a workspace answers. */
    inside: 200,
    hold: null as Promise<void> | null,
    /** The website can't be reached. */
    isAway: false,
    /** Near its end, the sign-in is renewed by the list. */
    lasts: seconds,
  };
  const asked: string[] = [];
  const stopped: string[] = [];
  const writes: { path: string; init: RequestInit }[] = [];
  website.fetch = async (url, init = {}) => {
    const { pathname } = new URL(url);
    asked.push(pathname);
    if (init.method && init.method !== 'GET')
      writes.push({ path: pathname, init });
    init.signal?.addEventListener('abort', () => stopped.push(pathname));
    await state.hold;
    if (state.isAway) throw new TypeError('fetch failed');
    if (pathname === LIST) {
      const { status } = state;
      if (status !== 200) return Response.json({}, { status });
      if (state.lasts <= NEAR_END) {
        // A renewal takes the cookie away for a moment.
        state.lasts = HOUR;
        signIn(null);
        signIn('anna');
      }
      return Response.json([
        { id: WORKSPACE, name: 'Mine', personal: true },
        { id: TEAM, name: 'Team', personal: false },
      ]);
    }
    if (state.inside !== 200)
      return Response.json({}, { status: state.inside });
    const { authorization = '' } = init.headers as Record<string, string>;
    const name = `Board of ${personOf(authorization)}`;
    return Response.json({ boards: [{ id: BOARD, name, task_lists: [] }] });
  };
  be('anna', seconds);
  const opened: string[] = [];
  const window = {
    openAt: (address: string) => void opened.push(address),
    window: {
      isDestroyed: () => false,
      isMinimized: () => false,
      isVisible: () => state.isVisible,
    },
  };
  const places = startPlaces(
    { maySave: () => mode === 'save', now: () => ({ window, pages: null }) },
    inMode([tasks], { tasks: mode })
  );
  t.after(() => {
    places.close();
    account.use(SESSION_PARTITION);
  });
  places.at('personal');
  await rest();
  const { online } = places;
  const hold = () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    state.hold = promise;
    return () => {
      state.hold = null;
      resolve();
    };
  };
  const word = async () => {
    const here = await online.here();
    assert.equal(here.is, 'here');
    return here.is === 'here' ? here.value.word : '';
  };
  /** From now on the sign-in ends soon, and nobody has said so yet. */
  const endsSoon = () => {
    state.lasts = ENDING;
    be('anna', ENDING);
  };
  const boards = (at: string) => online.list('tasks', at, 'boards', {});
  const lists = () => asked.filter((path) => path === LIST).length;
  return {
    ...{ asked, boards, endsSoon, hold, lists, online, opened, places, state },
    ...{ stopped, word, writes },
  };
}

test('a renewal is never cut off, also when another account comes', async (t) => {
  const { asked, hold, online, stopped } = await start(t, NEAR_END);
  const release = hold();
  const reading = online.here();
  await rest();
  assert.deepEqual(asked, [LIST]);
  be('ben');
  account.use('persist:ben');
  await rest();
  // Its answer holds the next sign-in of the account that was left.
  assert.deepEqual(stopped, []);
  release();
  assert.notEqual((await reading).is, 'here');
});

test('what was refused is asked again only after a click', async (t) => {
  const { lists, online, state } = await start(t, NEAR_END);
  state.status = 401;
  const no = { is: 'closed', why: 'sign-in' };
  for (let time = 0; time < 3; time += 1)
    assert.deepEqual(await online.here(), no);
  assert.equal(lists(), 1);
  state.status = 200;
  assert.deepEqual(await online.here(), no);
  online.tryAgain();
  assert.equal((await online.here()).is, 'here');
  assert.equal(lists(), 2);
});

for (const [status, why] of [
  [401, 'sign-in'],
  [429, 'stopped'],
] as const)
  test(`after a ${status}, a click on "Open again" opens the page`, async (t) => {
    const { places, state } = await start(t, NEAR_END);
    const page = {} as Parameters<typeof places.table.run>[3];
    const call = (ask: string) =>
      places.table.run(`at.tasks.${ask}`, {}, () => true, page);
    const no = { ok: true, value: { is: 'closed', why } };
    state.status = status;
    assert.deepEqual(await call('here'), no);
    state.status = 200;
    // To look alone doesn't help, however often.
    assert.deepEqual(await call('here'), no);
    assert.deepEqual(await call('here'), no);
    assert.ok((await call('tryAgain')).ok);
    const answer = await call('here');
    assert.ok(answer.ok);
    assert.equal((answer.value as { is: string }).is, 'here');
  });

test('the page of Tasks opens the website in the same workspace', async (t) => {
  const { opened, places } = await start(t);
  const page = {} as Parameters<typeof places.table.run>[3];
  const answer = await places.table.run(
    'at.tasks.website',
    {},
    () => true,
    page
  );
  assert.ok(answer.ok);
  assert.equal(opened.length, 1);
  assert.match(opened[0] ?? '', /^https:\/\/tuturuuu\.com\/tasks\/personal\//);
});

test('a later yes ends a refusal, so the next renewal needs no click', async (t) => {
  const { boards, endsSoon, online, state, word } = await start(t, NEAR_END);
  state.status = 401;
  assert.equal((await online.here()).is, 'closed');
  // Another part of the app has renewed the same sign-in meanwhile.
  state.status = 200;
  state.lasts = HOUR;
  be('anna');
  const at = await word();
  endsSoon();
  assert.equal((await boards(at)).is, 'here');
});

test('nothing is renewed while nobody can see the window', async (t) => {
  const { lists, online, state } = await start(t, NEAR_END);
  state.isVisible = false;
  assert.notEqual((await online.here()).is, 'here');
  assert.equal(lists(), 0);
  state.isVisible = true;
  assert.equal((await online.here()).is, 'here');
});

test('questions at the same time read the list of workspaces once', async (t) => {
  const { lists, online } = await start(t);
  const before = lists();
  const all = await Promise.all([
    online.here(),
    online.places(),
    online.here(),
  ]);
  for (const { is } of all) assert.equal(is, 'here');
  assert.equal(lists() - before, 1);
});

test('after five minutes nobody waits for the list, and it is read again', async (t) => {
  const { hold, lists, online, word } = await start(t, 3 * HOUR);
  await word();
  const before = lists();
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 6 * 60_000);
  const release = hold();
  assert.equal((await online.here()).is, 'here');
  await rest();
  assert.equal(lists() - before, 1);
  release();
  await rest();
  // After an hour an old list is no answer any more.
  t.mock.method(Date, 'now', () => now + 90 * 60_000);
  const again = hold();
  let isThere = false;
  const late = online.here().then(() => {
    isThere = true;
  });
  await rest();
  assert.equal(isThere, false);
  again();
  await late;
});

test('without internet, the last list stays until it is too old', async (t) => {
  const { lists, online, state, word } = await start(t, 3 * HOUR);
  const at = await word();
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 6 * 60_000);
  state.isAway = true;
  const before = lists();
  for (let time = 0; time < 3; time += 1) {
    assert.equal(await word(), at);
    await rest();
  }
  // It isn't tried again with every question.
  assert.equal(lists() - before, 1);
  t.mock.method(Date, 'now', () => now + 59 * 60_000);
  assert.equal(await word(), at);
  await rest();
  t.mock.method(Date, 'now', () => now + 61 * 60_000);
  assert.equal((await online.here()).is, 'closed');
});

test('a no to the list takes the last one away', async (t) => {
  const { online, state, word } = await start(t, 3 * HOUR);
  await word();
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 6 * 60_000);
  state.status = 401;
  await online.here();
  await rest();
  assert.deepEqual(await online.here(), { is: 'closed', why: 'sign-in' });
});

for (const from of ['another workspace', 'the list'] as const)
  test(`a 401 from ${from} leaves no last answer, also without a copy on this Mac`, async (t) => {
    const { boards, online, places, state, word } = await start(t, 3 * HOUR);
    const at = await word();
    await boards(at);
    const before = () =>
      online.before('tasks', at, { list: 'boards', given: {} });
    assert.match(JSON.stringify(await before()), /Board of anna/);
    if (from === 'the list') {
      const now = Date.now();
      t.mock.method(Date, 'now', () => now + 6 * 60_000);
      state.status = 401;
      await online.here();
    } else {
      places.at(TEAM);
      await rest();
      const team = await word();
      assert.notEqual(team, at);
      assert.notEqual(await before(), null);
      state.inside = 401;
      assert.equal((await boards(team)).is, 'closed');
    }
    await rest();
    assert.equal(await before(), null);
  });

test('a renewal waits for none that began while nobody looked', async (t) => {
  const { boards, endsSoon, hold, lists, online, state, word } = await start(
    t,
    3 * HOUR
  );
  const at = await word();
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 6 * 60_000);
  state.isVisible = false;
  const release = hold();
  await online.here();
  await rest();
  const before = lists();
  endsSoon();
  state.isVisible = true;
  const reading = boards(at);
  await rest();
  assert.equal(lists() - before, 1);
  release();
  assert.equal((await reading).is, 'here');
});

test('questions at the same time wait for one renewal', async (t) => {
  const { boards, endsSoon, lists, word } = await start(t);
  const at = await word();
  endsSoon();
  const answers = await Promise.all([boards(at), boards(at), boards(at)]);
  for (const answer of answers) assert.equal(answer.is, 'here');
  // The first one was to learn which workspaces there are.
  assert.equal(lists(), 2);
});

test('a stop while the sign-in is renewed stops everything', async (t) => {
  const { asked, boards, endsSoon, state, word } = await start(t);
  const at = await word();
  endsSoon();
  state.status = 429;
  const stop = { is: 'closed', why: 'stopped' };
  assert.deepEqual(await boards(at), stop);
  const before = asked.length;
  assert.deepEqual(await boards(at), stop);
  assert.equal(asked.length, before);
});

for (const next of [null, 'ben'])
  test(`in the same store, ${next ?? 'nobody'} sees nothing of Anna`, async (t) => {
    const { boards, hold, online, word } = await start(t);
    const at = await word();
    assert.match(JSON.stringify(await boards(at)), /Board of anna/);
    const release = hold();
    const late = boards(at);
    await rest();
    signIn(next);
    await believed();
    release();
    assert.doesNotMatch(JSON.stringify(await late), /anna/);
    const now = await boards(at);
    assert.equal(now.is, 'closed');
    const here = await online.here();
    if (next === null) {
      assert.equal(here.is, 'closed');
      return;
    }
    assert.ok(here.is === 'here' && here.value.word !== at);
    assert.match(JSON.stringify(await boards(here.value.word)), /of ben/);
  });

test('while the sign-in changes, the page of a workspace is emptied', async (t) => {
  const { places } = await start(t);
  const told: (string | undefined)[] = [];
  let item = 'tasks';
  const hear = accountPages({
    pages: () => ({
      get item() {
        return item;
      },
      changed: (reason) => void told.push(reason),
    }),
    settings: () => null,
    isPlaced: (app) => places.shows(app),
    tell: (reason) => void told.push(reason),
  });
  hear.changing();
  assert.deepEqual(told, ['changing']);
  hear.changed();
  assert.deepEqual(told, ['changing', 'account']);
  // Notes has no page for a workspace, and this Mac keeps what it shows.
  item = 'notes';
  hear.changing();
  item = 'tasks';
  places.at(null);
  hear.changing();
  assert.equal(told.length, 2);
});

test('a save leaves through the store of the account, and says nothing else', async (t) => {
  // The website takes a change only from a real browser window. The store is
  // that browser, and what Node sends by itself is turned away.
  const { online, word, writes } = await start(t, HOUR, 'save');
  const byNode = t.mock.method(globalThis, 'fetch', () => {
    throw new Error('Not through the store');
  });
  const at = await word();
  const fields = { name: 'Water the plants', list: BOARD };
  const change = { do: 'add', kind: 'task', fields } as const;
  await online.save('tasks', at, change, () => true);
  assert.equal(byNode.mock.callCount(), 0);
  assert.equal(writes.length, 1);
  const [write] = writes;
  assert.equal(write?.path, `/tasks/api/v1/workspaces/${WORKSPACE}/tasks`);
  // Neither a name of a browser nor an origin is made up here.
  assert.deepEqual(Object.keys(write?.init.headers ?? {}).sort(), [
    'authorization',
    'content-type',
  ]);
});

test('no file of the workspaces has a way of its own to the website', () => {
  const folder = new URL('../src/main/places/', import.meta.url);
  const files = readdirSync(folder, { recursive: true, encoding: 'utf8' });
  const code = files.filter((name) => name.endsWith('.ts'));
  assert.ok(code.includes('ask.ts') && code.includes('apps/tasks.ts'));
  for (const name of code) {
    const text = readFileSync(new URL(name, folder), 'utf8');
    assert.doesNotMatch(
      text,
      /(?<![\w.])fetch\(|globalThis|\bnet\b\.|node:https?|user-agent/i,
      name
    );
  }
});
