import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { SyncTrial } from '../src/main/dev/synced.ts';
import {
  listen,
  OWN,
  type Person,
  TEAM,
  TestServer,
} from '../src/main/dev/test-server.ts';
import type { SyncView } from '../src/main/synced/route.ts';
import type { AppActions, Screen } from '../src/main/this-mac/calls.ts';
import { aMac, fakeKeychain, NAMES, temporary } from './this-mac-help.ts';

const FIRST = 'Water the plants';
type Row = { id: string; name: string };

/** Installed apps that share nothing but the server, over real HTTP. */
async function aTrial(t: TestContext) {
  const server = new TestServer();
  const http = await listen(server, 0);
  t.after(() => http.close());
  const { port } = http.address() as AddressInfo;

  const install = async (folder = temporary(t), chain = fakeKeychain()) => {
    const own = await aMac(t, temporary(t));
    const { store } = await own.begin();
    const mac = {
      store,
      storeToWrite: async () => store,
      situation: async () => ({ is: 'ready' }),
    };
    let screen: Screen = 'tasks';
    const app = {
      state: () => ({ signedIn: false, screen, note: null }),
      show: (next: Screen) => void (screen = next),
    } as unknown as AppActions;
    const root = join(folder, 'Synced');
    // Slow on purpose: each test says itself when a sync runs.
    const options = { root, port, everyMs: 1e9, names: NAMES };
    const trial = new SyncTrial({ ...options, keychain: chain.keychain });
    t.after(() => trial.close());
    const calls = trial.calls(mac, app);
    const ask = async <T = unknown>(name: string, value: object = {}) => {
      const answer = await calls(name, value);
      if (!answer.ok) throw new Error(`${name}: ${answer.why}`);
      return answer.value as T;
    };
    await trial.start();
    await ask('state');
    const view = () => ask<SyncView>('sync');
    const tasks = async (show = 'open') =>
      (await ask<Row[]>('tasks', { show })).map(({ name }) => name).sort();
    const id = async (
      name: string,
      call = 'tasks',
      value: object = { show: 'open' }
    ) =>
      (await ask<Row[]>(call, value)).find((one) => one.name === name)?.id ??
      '';
    const add = async (name: string) => {
      const list = (await ask<Row[]>('lists'))[0]?.id;
      const fields = {
        ...{ name, description: '', list, priority: null },
        ...{ start: null, end: null, completed: null },
      };
      return ask<Row>('add', { kind: 'task', fields });
    };
    const enter = async (person: Person) => {
      assert.equal(await ask('syncSignIn', { person }), true);
      await ask('syncNow');
      await ask('syncPlace', { place: TEAM });
    };
    const again = () => {
      trial.close();
      return install(folder, chain);
    };
    const now = () => ask('syncNow');
    return { ask, calls, view, tasks, id, add, enter, again, now, root, store };
  };
  return { server, http, install };
}

test('two installs follow each other by the calls of the page', async (t) => {
  const { install } = await aTrial(t);
  const [one, two] = [await install(), await install()];
  await one.enter('an');
  await two.enter('an');
  assert.deepEqual(await one.tasks(), [FIRST]);

  await one.add('Buy rice');
  await one.now();
  await two.now();
  assert.deepEqual(await two.tasks(), ['Buy rice', FIRST]);
  const id = await two.id('Buy rice');
  await two.ask('done', { id, done: true });
  await two.now();
  await one.now();
  assert.deepEqual(await one.tasks(), [FIRST]);
  assert.deepEqual(await one.tasks('done'), ['Buy rice']);

  await one.ask('remove', { kind: 'task', id });
  await one.now();
  await two.now();
  assert.equal(await two.id('Buy rice', 'trash', {}), id);
  await two.ask('bringBack', { kind: 'task', id });
  await two.now();
  await one.now();
  assert.deepEqual(await one.tasks('done'), ['Buy rice']);
});

test('without a connection it goes on, over a restart, and catches up', async (t) => {
  const { install } = await aTrial(t);
  let one = await install();
  const two = await install();
  await one.enter('an');
  await two.enter('an');
  await one.ask('syncOffline', { is: true });
  await one.add('Written offline');
  await two.add('Meanwhile');
  await two.now();
  one = await one.again();
  const view = await one.view();
  assert.deepEqual(
    [view.isOffline, view.waiting, view.at, view.connection],
    [true, 1, TEAM, 'offline']
  );
  assert.deepEqual(await one.tasks(), [FIRST, 'Written offline'].sort());
  await one.ask('syncOffline', { is: false });
  await one.now();
  await two.now();
  const all = [FIRST, 'Meanwhile', 'Written offline'].sort();
  assert.deepEqual([await one.tasks(), await two.tasks()], [all, all]);
  assert.equal((await one.view()).waiting, 0);
});

test('an edit from elsewhere under an open task is never overwritten unseen', async (t) => {
  const { install } = await aTrial(t);
  const [one, two] = [await install(), await install()];
  await one.enter('an');
  await two.enter('binh');
  const id = await one.id(FIRST);
  await one.ask('read', { kind: 'task', id });
  await two.ask('change', {
    kind: 'task',
    id,
    fields: { description: 'By two' },
  });
  await two.now();
  await one.now();
  assert.equal(await one.ask('syncStale', { kind: 'task', id }), true);

  // Another part: both stay.
  await one.ask('change', { kind: 'task', id, fields: { name: 'New name' } });
  await one.now();
  assert.deepEqual((await one.view()).problems, []);
  // The same part: the page still showed the old text.
  await one.ask('change', {
    kind: 'task',
    id,
    fields: { description: 'By one' },
  });
  await one.now();
  const [problem] = (await one.view()).problems;
  assert.deepEqual(
    [problem?.is, problem?.mine, problem?.theirs?.description],
    ['conflict', { description: 'By one' }, 'By two']
  );
  await two.now();
  const read = () =>
    two.ask<{ description: string }>('read', { kind: 'task', id });
  assert.equal((await read()).description, 'By two');
  await one.ask('syncChoose', {
    change: problem?.id,
    keep: 'mine',
    version: problem?.version,
  });
  await one.now();
  await two.now();
  assert.equal((await read()).description, 'By one');
});

test('what the page showed last is what a deletion is compared with', async (t) => {
  const { install } = await aTrial(t);
  const [one, two] = [await install(), await install()];
  await one.enter('an');
  await two.enter('an');
  const id = await one.id(FIRST);
  await one.ask('read', { kind: 'task', id });
  await two.ask('change', { kind: 'task', id, fields: { description: 'New' } });
  await two.now();
  await one.now();
  await one.ask('remove', { kind: 'task', id });
  await one.now();
  assert.equal((await one.view()).problems[0]?.is, 'conflict');
  await two.now();
  assert.deepEqual(await two.tasks(), [FIRST]);
});

test('a list that was renamed elsewhere asks which name to keep', async (t) => {
  const { install } = await aTrial(t);
  const [one, two] = [await install(), await install()];
  await one.enter('an');
  await two.enter('an');
  const id = await one.id('To do', 'lists', {});
  await two.ask('change', { kind: 'list', id, fields: { name: 'Two' } });
  await two.now();
  await one.now();
  await one.ask('syncSaw', { kind: 'list', id, fields: { name: 'To do' } });
  await one.ask('change', { kind: 'list', id, fields: { name: 'One' } });
  await one.now();
  assert.equal((await one.view()).problems[0]?.is, 'conflict');
});

test('This Mac and a workspace never mix', async (t) => {
  const { install, server } = await aTrial(t);
  const one = await install();
  await one.add('Only here');
  await one.enter('an');
  assert.deepEqual(await one.tasks(), [FIRST]);
  const there = await one.id(FIRST);
  await one.ask('syncPlace', { place: null });
  assert.deepEqual(await one.tasks(), ['Only here']);
  // By its ID it is still changed where it is.
  await one.ask('change', {
    kind: 'task',
    id: there,
    fields: { name: 'There' },
  });
  await one.now();
  assert.ok(JSON.stringify(server.state).includes('There'));
  assert.ok(!JSON.stringify(server.state).includes('Only here'));
  // Home and Calendar are about this Mac, whatever Tasks shows.
  await one.ask('syncPlace', { place: TEAM });
  await one.ask('show', { screen: 'home' });
  assert.deepEqual(await one.tasks(), ['Only here']);
  await one.ask('show', { screen: 'tasks' });
  assert.deepEqual(await one.tasks(), ['There']);
});

test('signing out waits for the server, and then leaves nothing', async (t) => {
  const { install, http } = await aTrial(t);
  const one = await install();
  await one.enter('an');
  await one.ask('syncOffline', { is: true });
  await one.add('Not sent');
  const left = await one.ask<{ is: string; waiting: number }>('syncSignOut');
  assert.deepEqual([left.is, left.waiting], ['unsent', 1]);
  assert.deepEqual(await one.tasks(), ['Not sent', FIRST]);
  // Nobody else gets in over it.
  assert.equal(await one.ask('syncSignIn', { person: 'binh' }), false);
  await one.ask('syncOffline', { is: false });
  assert.deepEqual(await one.ask('syncSignOut'), { is: 'done' });
  assert.deepEqual(readdirSync(one.root), []);
  const view = await one.view();
  assert.deepEqual([view.person, view.at, view.places], [null, null, []]);

  // The next one sees nothing of them, nor of a workspace of theirs.
  await one.enter('binh');
  assert.deepEqual(
    (await one.view()).places.map(({ id }) => id),
    [TEAM]
  );
  assert.ok((await one.tasks()).includes('Not sent'), 'the server has it');
  await assert.rejects(one.ask('syncPlace', { place: OWN }));
  assert.ok(http.listening);
});

test('a sign-in that is over locks, and only the same person comes back', async (t) => {
  const { install, server } = await aTrial(t);
  const one = await install();
  await one.enter('an');
  await one.ask('syncOffline', { is: true });
  await one.add('Kept');
  server.state.sessions = {};
  await one.ask('syncOffline', { is: false });
  await one.now();
  assert.equal((await one.view()).connection, 'sign-in');
  await assert.rejects(one.ask('tasks', { show: 'open' }), /failed/);
  assert.equal(await one.ask('syncSignIn', { person: 'binh' }), false);
  await one.enter('an');
  await one.now();
  assert.deepEqual(await one.tasks(), ['Kept', FIRST]);
  assert.ok(JSON.stringify(server.state).includes('Kept'));
});

test('a new entry goes where it was begun, or nowhere', async (t) => {
  const { install, server } = await aTrial(t);
  const one = await install();
  await one.enter('an');
  const { place } = await one.view();
  const list = await one.id('To do', 'lists', {});
  const fields = {
    ...{ name: 'Draft', description: '', list, priority: null },
    ...{ start: null, end: null, completed: null },
  };
  server.setMember(TEAM, 'an', false);
  await one.now();
  assert.equal((await one.view()).at, null);
  const here = (await one.ask<Row[]>('lists'))[0]?.id;
  const entries = [
    { kind: 'task', fields },
    { kind: 'task', fields: { ...fields, list: here } },
    { kind: 'task', fields: { ...fields, list: null } },
    { kind: 'list', fields: { name: 'L', status: 'done', colour: 'RED' } },
  ];
  for (const entry of entries)
    assert.equal((await one.calls('add', { ...entry, place })).ok, false);
  assert.deepEqual(await one.tasks(), []);
  assert.ok((await one.calls('add', { ...entries[1], place: null })).ok);
  assert.deepEqual(await one.tasks(), ['Draft']);
});

test('to add again after a lost answer never replaces what others wrote', async (t) => {
  const { install } = await aTrial(t);
  const [one, two] = [await install(), await install()];
  await one.enter('an');
  await two.enter('binh');
  const [list] = await one.ask<Row[]>('lists');
  const { place } = await one.view();
  const task = {
    ...{ name: 'Buy rice', description: '', list: list?.id, priority: null },
    ...{ start: null, end: null, completed: null },
  };
  const trip = { name: 'Trip', status: 'not_started', colour: 'BLUE' };
  const ids = ['task', 'list'].map((kind) => ({
    kind,
    id: crypto.randomUUID(),
    fields: kind === 'task' ? task : trip,
  }));
  for (const { kind, id, fields } of ids) {
    // It is saved, and the page never hears of it.
    await one.ask('add', { kind, id, fields, place });
    await one.now();
    await two.now();
    await two.ask('read', { kind, id }).catch(() => {});
    await two.ask('change', { kind, id, fields: { name: 'By the other' } });
    await two.now();
    await one.now();
    // The same again: nothing changes.
    await one.ask('add', { kind, id, fields, place });
    await one.now();
    const { problems } = await one.view();
    assert.ok(!problems.some((each) => each.kind === kind));
    // With a new name: both of them are shown.
    await one.ask('add', { kind, id, fields, place });
    await one.ask('change', { kind, id, fields: { name: 'By me' } });
    await one.now();
    const problem = (await one.view()).problems.find(
      (each) => each.kind === kind
    );
    assert.deepEqual(
      [problem?.theirs?.name, problem?.mine.name],
      ['By the other', 'By me']
    );
  }
});

test('back to the first words after two lost answers: nothing is lost', async (t) => {
  for (const isEdited of [false, true]) {
    const { install } = await aTrial(t);
    const [one, two] = [await install(), await install()];
    await one.enter('an');
    await two.enter('binh');
    const [list] = await one.ask<Row[]>('lists');
    const { place } = await one.view();
    const id = crypto.randomUUID();
    const fields = {
      ...{ name: 'Rice', description: '', list: list?.id, priority: null },
      ...{ start: null, end: null, completed: null },
    };
    const kind = 'task';
    const add = () => one.ask('add', { kind, id, fields, place });
    const name = (to: string) =>
      one.ask('change', { kind, id, fields: { name: to } });
    // Both are saved, and the page hears of neither.
    await add();
    await add();
    await name('Bread');
    await one.now();
    await two.now();
    if (isEdited) {
      await two.ask('read', { kind, id });
      await two.ask('change', { kind, id, fields: { name: 'By the other' } });
      await two.now();
      await one.now();
    }
    // What the form says when somebody goes back to the first name.
    await add();
    await name('Rice');
    await one.now();
    const { problems } = await one.view();
    assert.deepEqual(
      problems.map(({ mine, theirs }) => [mine.name, theirs?.name]),
      isEdited ? [['Rice', 'By the other']] : []
    );
    assert.ok((await one.tasks()).includes('Rice'));
    assert.ok(!(await one.tasks()).includes('Bread'));
  }
});

test('a list that is gone is a clear no, and another place is not', async (t) => {
  const { install } = await aTrial(t);
  const one = await install();
  await one.enter('an');
  const { place } = await one.view();
  const fields = {
    ...{ name: 'Lost', description: '', list: crypto.randomUUID() },
    ...{ priority: null, start: null, end: null, completed: null },
  };
  const add = (where: string | null) =>
    one.calls('add', { kind: 'task', fields, place: where });
  const why = async (where: string | null) => {
    const answer = await add(where);
    return answer.ok ? 'ok' : answer.why;
  };
  assert.equal(await why(place), 'not-allowed');
  assert.equal(await why('somebody else'), 'failed');
});

test('who takes a tick back goes by the list, not by an old panel', async (t) => {
  const { install } = await aTrial(t);
  const [one, two] = [await install(), await install()];
  await one.enter('an');
  await two.enter('binh');
  const id = await one.id(FIRST);
  await one.ask('read', { kind: 'task', id });
  await two.ask('done', { id, done: true });
  await two.now();
  await one.now();
  assert.ok((await one.tasks('done')).includes(FIRST));
  await one.ask('done', { id, done: false });
  await one.now();
  await two.now();
  assert.ok((await two.tasks()).includes(FIRST));
});

test('a sign-in as somebody else than was asked opens nothing', async (t) => {
  const { install, server } = await aTrial(t);
  const one = await install();
  const { signIn } = server;
  server.signIn = () => signIn.call(server, 'binh');
  assert.equal(await one.ask('syncSignIn', { person: 'an' }), false);
  assert.equal((await one.view()).person, null);
  server.signIn = signIn;
  assert.equal(await one.ask('syncSignIn', { person: 'an' }), true);
});

test('an editor that outlived a sign-in still knows what it showed', async (t) => {
  const { install, server } = await aTrial(t);
  const [one, two] = [await install(), await install()];
  await one.enter('an');
  await two.enter('binh');
  const id = await one.id(FIRST);
  await one.ask('read', { kind: 'task', id });
  for (const [token, account] of Object.entries(server.state.sessions))
    if (account.startsWith('1')) delete server.state.sessions[token];
  await one.now();
  assert.equal((await one.view()).places[0]?.isReady, false);
  const change = (name: string) => ({
    kind: 'task',
    id,
    fields: { description: name },
  });
  await two.ask('change', change('By two'));
  await two.now();
  await one.enter('an');
  assert.equal(await one.ask('syncStale', { kind: 'task', id }), true);
  await one.ask('change', change('By one'));
  await one.now();
  const [problem] = (await one.view()).problems;
  assert.deepEqual(
    [problem?.is, problem?.theirs?.description],
    ['conflict', 'By two']
  );
});

test('the page hears of news at once, and a locked app writes nothing', async (t) => {
  const { install } = await aTrial(t);
  const one = await install();
  const { news } = await one.view();
  const next = one.ask<SyncView>('syncAfter', { news });
  await one.ask('syncSignIn', { person: 'an' });
  assert.notEqual((await next).news, news);
  const no = () => false;
  for (const [name, value] of [
    ['syncSignOut', {}],
    ['syncChoose', { change: OWN, keep: 'mine', version: 'v' }],
    ['syncSignIn', { person: 'an' }],
  ] as const)
    assert.equal((await one.calls(name, value, no)).ok, false, name);
  assert.equal((await one.view()).person, 'An (test)');
  for (const [name, value] of [
    ['sync', { more: 1 }],
    ['syncAfter', { news: 'x' }],
    ['syncChoose', { change: 'x', keep: 'mine', version: 'v' }],
    ['syncSaw', { kind: 'event', id: OWN, fields: {} }],
    ['syncChoose', { change: OWN, keep: 'mine' }],
    ['syncPlace', { place: 'x' }],
  ] as const)
    assert.equal((await one.calls(name, value)).ok, false, name);
});

test('the simulated server answers nobody but these apps', async (t) => {
  const { http } = await aTrial(t);
  const { port } = http.address() as AddressInfo;
  const post = (headers: Record<string, string>) =>
    fetch(`http://127.0.0.1:${port}/sign-in`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ person: 'an' }),
    });
  assert.equal((await post({})).status, 400);
  assert.equal(
    (await post({ 'x-tuturuuu-test': '1', origin: 'https://example.com' }))
      .status,
    400
  );
  assert.equal((await post({ 'x-tuturuuu-test': '1' })).status, 200);
});
