import assert from 'node:assert/strict';
import { chmodSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { OWN, TEAM, TestServer } from '../src/main/dev/test-server.ts';
import { NoAnswer } from '../src/main/synced/protocol.ts';
import { LONGEST_MS } from '../src/main/synced/workspace.ts';
import { aWorld } from './synced-help.ts';
import { temporary } from './this-mac-help.ts';

const FIRST = 'Water the plants';
const BINH = '22222222-2222-4222-8222-222222222222';

/** Two people with the same workspace, both up to date. */
async function aPair(t: Parameters<typeof aWorld>[0]) {
  const world = aWorld(t);
  const [one, two] = [await world.app('an'), await world.app('binh')];
  await one.sync();
  await two.sync();
  const both = async () => {
    await one.sync();
    await two.sync();
    await one.sync();
  };
  const choose = (keep: 'mine' | 'theirs') =>
    one.account.workspace(TEAM)?.choose(one.problems()[0]?.id ?? '', keep);
  return { ...world, one, two, both, choose };
}
/** What the server has of an entry. */
const there = (server: TestServer, id: string) =>
  server.state.spaces[TEAM]?.entries[id]?.value as
    | Record<string, unknown>
    | undefined;

test('an edit of something that was deleted elsewhere is a choice', async (t) => {
  for (const keep of ['mine', 'theirs'] as const) {
    const { one, two, both, choose, server } = await aPair(t);
    const { id } = one.task(FIRST);
    one.store.change('task', id, { description: 'Twice a week' });
    two.store.remove('task', id);
    await two.sync();
    await one.sync();
    const [problem] = one.problems();
    assert.deepEqual(
      [problem?.is, problem?.mine],
      ['conflict', { description: 'Twice a week' }]
    );
    assert.notEqual(problem?.theirs?.trash, null);
    assert.equal(there(server, id)?.description, '', 'not hidden in there');
    assert.equal(choose(keep), true);
    await both();
    const all = keep === 'mine' ? [FIRST] : [];
    assert.deepEqual([one.tasks(), two.tasks()], [all, all]);
    if (keep === 'mine')
      assert.equal(two.task(FIRST).description, 'Twice a week');
    assert.deepEqual(one.waiting(), []);
  }
});

test('"mine" brings back the deleted list as well', async (t) => {
  const { one, two, both, choose } = await aPair(t);
  const { id, list } = one.task(FIRST);
  one.store.change('task', id, { name: 'Still needed' });
  two.store.remove('list', list);
  await two.sync();
  await one.sync();
  assert.equal(choose('mine'), true);
  await both();
  assert.deepEqual([one.waiting(), one.problems()], [[], []]);
  assert.deepEqual(two.tasks(), ['Still needed']);
  assert.ok(two.store.lists().some((other) => other.id === list));
});

test('a list is not deleted over a task that nobody saw', async (t) => {
  const { one, two, both, choose, server } = await aPair(t);
  const { list } = one.task(FIRST);
  one.store.remove('list', list);
  two.store.add('task', {
    ...{ name: 'New over there', description: '', list, priority: null },
    ...{ start: null, end: null, completed: null },
  });
  await two.sync();
  await one.sync();
  assert.equal(there(server, list)?.trash, null);
  const [problem] = one.problems();
  assert.deepEqual([problem?.is, problem?.kind], ['conflict', 'list']);
  assert.equal(choose('mine'), false, 'only after a look at it');
  assert.equal(choose('theirs'), true);
  await both();
  assert.deepEqual(
    [one.tasks(), two.tasks()],
    [['New over there'], ['New over there']]
  );
  one.store.remove('list', list);
  await both();
  assert.notEqual(there(server, list)?.trash, null);
  assert.deepEqual([two.tasks(), one.problems()], [[], []]);
});

test('a list waits while one of its tasks needs a choice', async (t) => {
  const { one, two, both, choose, server } = await aPair(t);
  const { id, list } = one.task(FIRST);
  one.store.remove('list', list);
  two.store.change('task', id, { description: 'Edited' });
  await two.sync();
  await one.sync();
  assert.deepEqual(
    one.problems().map(({ kind }) => kind),
    ['task']
  );
  assert.equal(there(server, list)?.trash, null);
  assert.equal(choose('mine'), true);
  await both();
  assert.notEqual(there(server, list)?.trash, null);
  assert.deepEqual([one.problems(), one.waiting()], [[], []]);
});

test('a new task for a list that is gone stays readable here', async (t) => {
  const { one, two, server } = await aPair(t);
  const { list } = one.task(FIRST);
  two.store.remove('list', list);
  await two.sync();
  one.store.add('task', {
    ...{ name: 'For that list', description: '', list, priority: null },
    ...{ start: null, end: null, completed: null },
  });
  await one.sync();
  assert.deepEqual(
    one.problems().map(({ why, mine }) => [why, mine.name]),
    [['gone', 'For that list']]
  );
  assert.ok(!JSON.stringify(server.state.spaces).includes('For that list'));
});

test('to discard one change leaves the others alone', async (t) => {
  const { one, server } = await aPair(t);
  const { id } = one.task(FIRST);
  one.store.change('task', id, { name: 'My name' });
  one.store.change('task', id, { description: 'My text' });
  const added = one.add('Mine');
  one.store.change('task', added.id, { description: 'With more' });
  server.setMember(TEAM, 'an', false);
  one.line.asked.length = 0;
  await one.sync();
  assert.ok(!one.line.asked.includes('send'), 'nothing went out');
  const all = one.problems();
  assert.deepEqual(
    all.map(({ part }) => part),
    ['name', 'description', 'new']
  );
  // What goes with the new one is shown with it.
  assert.equal(all[2]?.mine.description, 'With more');
  const space = one.account.workspace(TEAM);
  space?.choose(all[0]?.id ?? '', 'discard');
  await one.restart();
  assert.deepEqual(
    one.problems().map(({ mine }) => mine.description),
    ['My text', 'With more']
  );
  one.account.workspace(TEAM)?.choose(all[2]?.id ?? '', 'discard');
  assert.deepEqual(
    one.waiting().map(({ part }) => part),
    ['description']
  );
});

test('what was sent before the access ended is still confirmed', async (t) => {
  const { app, server } = aWorld(t);
  const one = await app('an');
  await one.sync();
  one.add('Arrived');
  one.line.before = ['receipts', () => server.setMember(TEAM, 'an', false)];
  // The answer to this question is lost, and the app is closed.
  const { receipts } = server;
  server.receipts = () => {
    throw new Error('lost');
  };
  await one.sync().catch(() => {});
  server.receipts = receipts;
  await one.restart();
  await one.sync();
  assert.deepEqual(one.problems(), []);
  assert.equal(one.account.workspace(TEAM), null);
  assert.equal((await one.account.signOut()).is, 'done');
});

test('a server that could not write has confirmed nothing', async (t) => {
  const folder = temporary(t);
  const file = join(folder, 'state.json');
  const { app, server } = aWorld(t, file);
  const one = await app('an');
  await one.sync();
  const kept = one.add('On the disk');
  // Nothing can be written there, though the change itself was fine.
  chmodSync(folder, 0o500);
  for (let count = 0; count < 2; count++) {
    await one.sync();
    assert.ok(!JSON.stringify(server.state).includes('On the disk'));
    assert.equal(one.waiting().length, 1);
    assert.equal((await one.account.signOut()).is, 'unsent');
  }
  chmodSync(folder, 0o700);
  await one.sync();
  assert.deepEqual(one.waiting(), []);
  assert.ok(new TestServer(file).state.spaces[TEAM]?.entries[kept.id]);
});

test('a change without a receipt goes out again under its ID', async (t) => {
  const { app, server } = aWorld(t);
  const one = await app('an');
  await one.sync();
  const before = structuredClone(server.state);
  const { id } = one.add('Forgotten by the server');
  const [change] = one.waiting();
  // It says "saved", and then it starts again from an older copy.
  one.line.before = ['receipts', () => void (server.state = before)];
  await one.sync();
  assert.deepEqual(
    one.waiting().map((again) => [again.id, again.state]),
    [[change?.id, 'sending']]
  );
  await one.sync();
  assert.deepEqual(one.waiting(), []);
  assert.equal(there(server, id)?.name, 'Forgotten by the server');
});

test('nobody signs out over a folder whose owner can’t be read', async (t) => {
  const { app } = aWorld(t);
  const one = await app('an');
  await one.sync();
  one.line.isOff = true;
  one.add('In the old queue');
  const folder = one.account.workspace(TEAM)?.folder.folder ?? '';
  one.account.close();
  const path = join(one.root, folder, 'owner');
  const owner = readFileSync(path);
  writeFileSync(path, 'x');
  one.line.isOff = false;
  const folders = readdirSync(one.root).length;
  await one.restart();
  await one.sync();
  assert.equal(readdirSync(one.root).length, folders, 'no second one');
  const left = await one.account.signOut();
  assert.equal(left.is === 'unsent' && left.isUnreadable, true);
  writeFileSync(path, owner);
  await one.restart();
  await one.sync();
  assert.ok(one.tasks().includes('In the old queue'));
  assert.equal((await one.account.signOut()).is, 'done');
});

test('a sign-out that can’t be written down has not happened', async (t) => {
  const { app } = aWorld(t);
  const one = await app('an');
  await one.sync();
  const fails = () => {
    throw new Error('The disk is full');
  };
  assert.equal((await one.account.signOut(fails)).is, 'unsent');
  assert.deepEqual(one.tasks(), [FIRST]);
  one.add('Goes on');
  await one.restart();
  assert.ok(one.tasks().includes('Goes on'), 'no folder was marked');
  assert.deepEqual(await one.account.signOut(), { is: 'done' });
  assert.deepEqual(readdirSync(one.root), []);
});

test('a sign-in that changes hands in the middle writes nothing', async (t) => {
  const { app, server } = aWorld(t);
  const one = await app('an');
  await one.sync();
  one.add('By An');
  one.line.before = [
    'send',
    () => void (server.state.sessions[one.token] = BINH),
  ];
  await one.sync();
  assert.equal(one.account.connection, 'sign-in');
  assert.ok(!JSON.stringify(server.state).includes('By An'));
  assert.equal(one.waiting().length, 1);
});

test('the end of a sign-in counts, whatever went wrong before it', async (t) => {
  const { app, server } = aWorld(t);
  const one = await app('an');
  await one.sync();
  for (const space of Object.values(server.state.spaces)) space.revision++;
  one.line.before = [
    'read',
    () => {
      server.state.sessions = {};
      throw new NoAnswer();
    },
  ];
  await one.sync();
  assert.equal(one.account.connection, 'sign-in');
  one.line.isOff = true;
  await one.restart();
  for (const id of [TEAM, OWN])
    assert.equal(one.account.workspace(id)?.store ?? null, null);
});

test('others’ words are hidden while it is shut, and stay shut', async (t) => {
  const { one, two, clock } = await aPair(t);
  const { id } = one.task(FIRST);
  one.store.change('task', id, { name: 'June' });
  two.store.change('task', id, { name: 'July' });
  await two.sync();
  await one.sync();
  assert.equal(one.problems()[0]?.theirs?.name, 'July');
  one.line.isOff = true;
  clock.now += LONGEST_MS - 30_000;
  assert.ok(one.account.workspace(TEAM)?.store);
  clock.now += 30_000;
  const [problem] = one.problems();
  assert.deepEqual([problem?.theirs, problem?.mine], [null, { name: 'June' }]);
  assert.equal(
    one.account.workspace(TEAM)?.choose(problem?.id ?? '', 'mine'),
    false
  );
  clock.now -= 30_000;
  assert.equal(one.account.workspace(TEAM)?.store, null, 'clock corrected');
  one.line.isOff = false;
  await one.sync();
  assert.equal(one.problems()[0]?.theirs?.name, 'July');
});
