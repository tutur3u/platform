import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { OWN, TEAM } from '../src/main/dev/test-server.ts';
import { LONGEST_MS } from '../src/main/synced/workspace.ts';
import { aWorld } from './synced-help.ts';
import { aMac, snapshot, temporary } from './this-mac-help.ts';

const FIRST = 'Water the plants';

test('every workspace is prepared, and is ready only when it is whole', async (t) => {
  const { app, server } = aWorld(t);
  server.partSize = 1;
  const one = await app();
  assert.deepEqual(one.account.names(), []);
  await one.sync();
  assert.deepEqual(
    one.account.names().map(({ id, isReady }) => [id, isReady]),
    [
      [TEAM, true],
      [OWN, true],
    ]
  );
  assert.deepEqual(one.tasks(), [FIRST]);
  assert.equal(one.account.connection, 'online');
});

test('half of a workspace is never called ready', async (t) => {
  const { app, server } = aWorld(t);
  const one = await app();
  const read = server.read.bind(server);
  server.read = (...given) => ({ ...read(...given), total: 99 });
  await one.sync();
  assert.deepEqual(
    one.account.names().map(({ isReady }) => isReady),
    [false, false]
  );
  assert.equal(one.account.connection, 'offline');
});

test('a change goes from one app to the other, in both directions', async (t) => {
  const { app } = aWorld(t);
  const [one, two] = [await app(), await app()];
  await one.sync();
  await two.sync();
  one.add('From one');
  assert.ok(one.tasks().includes('From one'), 'at once, before any sync');
  await one.sync();
  await two.sync();
  assert.deepEqual(two.tasks(), ['From one', FIRST].sort());
  two.store.change('task', two.task('From one').id, { name: 'Changed by two' });
  await two.sync();
  await one.sync();
  assert.deepEqual(one.tasks(), ['Changed by two', FIRST].sort());
  assert.deepEqual([one.waiting(), two.waiting()], [[], []]);
});

test('what is done offline survives a restart and goes out later', async (t) => {
  const { app } = aWorld(t);
  const [one, two] = [await app(), await app()];
  await one.sync();
  await two.sync();
  one.line.isOff = true;
  const list = one.store.add('list', {
    name: 'New list',
    status: 'active',
    colour: 'RED',
  });
  const made = one.add('Offline');
  one.store.change('task', made.id, { list: list.id, priority: 'high' });
  one.store.change('task', one.task(FIRST).id, { completed: 5 });
  await one.sync();
  assert.equal(one.account.connection, 'offline');
  await one.restart();
  assert.deepEqual(one.tasks(), ['Offline', FIRST].sort());
  assert.equal(one.store.read('task', made.id)?.list, list.id);
  one.line.isOff = false;
  await one.sync();
  assert.deepEqual(one.waiting(), []);
  await two.sync();
  const there = two.store.read('task', made.id);
  assert.deepEqual([there?.list, there?.priority], [list.id, 'high']);
  assert.equal(two.task(FIRST).completed, 5);
});

test('a lost answer makes no second task, also after a restart', async (t) => {
  const { app, server } = aWorld(t);
  const one = await app();
  await one.sync();
  one.add('Once');
  one.line.losesAnswer = true;
  await one.sync();
  assert.equal(one.waiting()[0]?.state, 'sending');
  await one.sync();
  await one.restart();
  one.line.losesAnswer = false;
  await one.sync();
  const all = Object.values(server.state.spaces[TEAM]?.entries ?? {});
  assert.equal(all.filter(({ value }) => value.name === 'Once').length, 1);
  assert.equal(all.find(({ value }) => value.name === 'Once')?.version, 1);
  assert.deepEqual(one.waiting(), []);
});

test('an edit after a lost answer is a change of its own', async (t) => {
  const { app } = aWorld(t);
  const one = await app();
  await one.sync();
  const { id } = one.task(FIRST);
  one.store.change('task', id, { name: 'A' });
  one.line.losesAnswer = true;
  await one.sync();
  one.store.change('task', id, { name: 'B' });
  assert.equal(one.waiting().length, 2);
  one.line.losesAnswer = false;
  await one.sync();
  assert.deepEqual(
    [one.tasks(), one.waiting(), one.problems()],
    [['B'], [], []]
  );
});

test('two people change the same field: nothing is lost, and one chooses', async (t) => {
  for (const keep of ['mine', 'theirs'] as const) {
    const { app } = aWorld(t);
    const [one, two] = [await app('an'), await app('binh')];
    await one.sync();
    await two.sync();
    const { id } = one.task(FIRST);
    one.store.change('task', id, { name: 'June', priority: 'low' });
    two.store.change('task', id, { name: 'July' });
    await two.sync();
    await one.sync();
    const [problem, ...others] = one.problems();
    assert.equal(others.length, 0);
    assert.deepEqual(
      [problem?.is, problem?.mine.name, problem?.theirs?.name],
      ['conflict', 'June', 'July']
    );
    assert.deepEqual(one.tasks(), ['June'], 'their own words stay in sight');
    await two.sync();
    assert.deepEqual(two.tasks(), ['July'], 'nothing was overwritten');
    assert.ok(one.account.workspace(TEAM)?.choose(problem?.id ?? '', keep));
    await one.sync();
    await two.sync();
    const name = keep === 'mine' ? 'June' : 'July';
    assert.deepEqual([one.tasks(), two.tasks()], [[name], [name]]);
    assert.equal(two.task(name).priority, 'low', 'the other field was free');
    assert.deepEqual(one.problems(), []);
  }
});

test('deleting never takes an edit along that nobody saw', async (t) => {
  const { app } = aWorld(t);
  const [one, two] = [await app('an'), await app('binh')];
  await one.sync();
  await two.sync();
  const { id } = one.task(FIRST);
  one.store.remove('task', id);
  assert.deepEqual(one.tasks(), []);
  two.store.change('task', id, { description: 'Twice a week' });
  await two.sync();
  await one.sync();
  assert.equal(one.problems()[0]?.part, 'trash');
  assert.equal(one.problems()[0]?.theirs?.description, 'Twice a week');
  await two.sync();
  assert.deepEqual(two.tasks(), [FIRST]);
  one.account.workspace(TEAM)?.choose(one.problems()[0]?.id ?? '', 'mine');
  await one.sync();
  await two.sync();
  assert.deepEqual(two.tasks(), []);
  assert.equal(two.store.trash().tasks[0]?.id, id, 'and it is in the trash');
  two.store.bringBack('task', id);
  await two.sync();
  await one.sync();
  assert.deepEqual(one.tasks(), [FIRST]);
});

test('a list goes with its tasks, and comes back with them elsewhere', async (t) => {
  const { app } = aWorld(t);
  const [one, two] = [await app(), await app()];
  await one.sync();
  await two.sync();
  const list = one.task(FIRST).list;
  one.store.remove('list', list);
  await one.sync();
  await two.sync();
  assert.deepEqual(
    [two.tasks(), two.store.lists().some(({ id }) => id === list)],
    [[], false]
  );
  two.store.bringBack('list', list);
  await two.sync();
  await one.sync();
  assert.deepEqual(one.tasks(), [FIRST]);
  assert.deepEqual([one.problems(), two.problems()], [[], []]);
});

test('an app that speaks another version sends nothing and keeps all', async (t) => {
  const { app, server } = aWorld(t);
  const one = await app();
  await one.sync();
  one.add('Waits for the update');
  for (const protocol of [
    { from: 2, to: 3 },
    { from: 0, to: 0 },
  ]) {
    server.protocol = protocol;
    one.line.asked.length = 0;
    await one.sync();
    assert.equal(one.account.connection, 'update');
    assert.deepEqual(one.line.asked, ['hello']);
    assert.equal(one.waiting()[0]?.state, 'waiting');
    assert.deepEqual(one.tasks(), [FIRST, 'Waits for the update'].sort());
  }
  assert.equal((await one.account.signOut()).is, 'unsent');
  server.protocol = { from: 1, to: 2 };
  await one.sync();
  assert.deepEqual(one.waiting(), []);
});

test('signing out sends first, and removes only when the server has it', async (t) => {
  const { app } = aWorld(t);
  const [one, two] = [await app(), await app()];
  await one.sync();
  one.add('Last words');
  one.line.isOff = true;
  const before = one.waiting();
  assert.deepEqual(await one.account.signOut(), {
    is: 'unsent',
    connection: 'offline',
    waiting: 1,
    choices: 0,
    isUnreadable: false,
  });
  assert.deepEqual(one.waiting(), before);
  one.add('Still possible');
  one.line.isOff = false;
  assert.deepEqual(await one.account.signOut(), { is: 'done' });
  assert.deepEqual(readdirSync(one.root), []);
  await two.sync();
  assert.deepEqual(two.tasks(), ['Last words', 'Still possible', FIRST].sort());
});

test('no sign-out while an answer is lost, a choice is open or a receipt is missing', async (t) => {
  const { app, server } = aWorld(t);
  const [one, two] = [await app('an'), await app('binh')];
  await one.sync();
  await two.sync();
  one.line.losesAnswer = true;
  one.add('Unclear');
  assert.equal((await one.account.signOut()).is, 'unsent');
  one.line.losesAnswer = false;
  const { id } = one.task(FIRST);
  two.store.change('task', id, { name: 'July' });
  await two.sync();
  one.store.change('task', id, { name: 'June' });
  const left = await one.account.signOut();
  assert.deepEqual(
    [left.is, left.is === 'unsent' && left.choices],
    ['unsent', 1]
  );
  one.account.workspace(TEAM)?.choose(one.problems()[0]?.id ?? '', 'theirs');
  const receipts = server.receipts.bind(server);
  server.receipts = () => [];
  one.add('Not confirmed');
  assert.equal((await one.account.signOut()).is, 'unsent');
  assert.ok(one.tasks().includes('Not confirmed'));
  server.receipts = receipts;
  assert.equal((await one.account.signOut()).is, 'done');
});

test('a sign-out that was stopped halfway is finished at the next start', async (t) => {
  const { app } = aWorld(t);
  const one = await app();
  await one.sync();
  const [folder = ''] = readdirSync(one.root);
  one.account.close();
  const { writeFileSync } = await import('node:fs');
  writeFileSync(join(one.root, folder, 'leaving'), '');
  await one.restart();
  assert.equal(existsSync(join(one.root, folder)), false);
  assert.equal(one.account.names().length, 1);
});

test('access taken away: the copy goes, nothing is sent, the words stay', async (t) => {
  const { app, server } = aWorld(t);
  const one = await app('binh');
  await one.sync();
  one.line.isOff = true;
  one.add('My own words');
  server.setMember(TEAM, 'binh', false);
  one.line.isOff = false;
  const revision = server.state.spaces[TEAM]?.revision;
  await one.sync();
  assert.equal(one.account.workspace(TEAM)?.store, null);
  assert.equal(server.state.spaces[TEAM]?.revision, revision);
  const [problem] = one.problems();
  assert.deepEqual(
    [problem?.is, problem?.why, problem?.mine.name],
    ['refused', 'no-access', 'My own words']
  );
  server.setMember(TEAM, 'binh', true);
  await one.sync();
  assert.deepEqual(
    one.waiting()[0]?.state,
    'refused',
    'never sent by itself later'
  );
  assert.equal(server.state.spaces[TEAM]?.revision, revision);
  server.setMember(TEAM, 'binh', false);
  await one.sync();
  one.account.workspace(TEAM)?.choose(problem?.id ?? '', 'discard');
  await one.sync();
  assert.deepEqual(readdirSync(one.root), []);
});

test('access taken away in the middle of a sync counts at once', async (t) => {
  const { app, server } = aWorld(t);
  const one = await app('binh');
  await one.sync();
  one.add('Too late');
  one.line.before = ['send', () => server.setMember(TEAM, 'binh', false)];
  await one.sync();
  assert.equal(one.account.workspace(TEAM)?.store, null);
  assert.equal(one.problems()[0]?.why, 'no-access');
});

test('two accounts on one computer never see or send each other’s work', async (t) => {
  const { app, server } = aWorld(t);
  const an = await app('an');
  await an.sync();
  an.line.isOff = true;
  an.add('Only An');
  an.account.close();
  const binh = await app('binh', an.root, an.chain);
  assert.deepEqual(binh.account.names(), [], 'nothing of An is opened');
  await binh.sync();
  assert.deepEqual(binh.tasks(), [FIRST]);
  assert.equal(binh.account.workspace(OWN), null);
  assert.equal((await binh.account.signOut()).is, 'done');
  assert.ok(!JSON.stringify(server.state).includes('Only An'));
  await an.restart();
  assert.deepEqual(an.tasks(), ['Only An', FIRST].sort());
  an.line.isOff = false;
  await an.sync();
  assert.deepEqual(an.waiting(), []);
});

test('another account behind the same sign-in locks, and sends nothing', async (t) => {
  const { app, server } = aWorld(t);
  const one = await app('an');
  await one.sync();
  one.add('For An only');
  server.state.sessions[one.token] = '22222222-2222-4222-8222-222222222222';
  one.line.asked.length = 0;
  await one.sync();
  assert.deepEqual(
    [one.account.connection, one.line.asked],
    ['sign-in', ['hello']]
  );
  assert.equal(one.account.workspace(TEAM)?.store, null);
  assert.equal(one.waiting().length, 1);
  await one.restart();
  assert.equal(
    one.account.workspace(TEAM)?.store,
    null,
    'also after a restart'
  );
  server.state.sessions[one.token] = one.id;
  await one.sync();
  assert.deepEqual(one.tasks(), ['For An only', FIRST].sort());
});

test('without the server’s word it shuts after 72 hours, whatever the clock says', async (t) => {
  const { app, clock } = aWorld(t);
  const one = await app();
  await one.sync();
  one.line.isOff = true;
  one.add('Kept');
  const start = clock.now;
  clock.now = start + LONGEST_MS - 1;
  assert.ok(one.account.workspace(TEAM)?.store);
  clock.now = start;
  assert.equal(one.account.workspace(TEAM)?.store, null, 'the clock went back');
  clock.now = start + LONGEST_MS;
  assert.equal(one.account.workspace(TEAM)?.store, null);
  await one.restart();
  assert.equal(one.account.workspace(TEAM)?.isReady, false, 'the copy is gone');
  assert.equal(one.waiting().length, 1);
  one.line.isOff = false;
  await one.sync();
  assert.deepEqual(one.tasks(), ['Kept', FIRST].sort());
});

test('a damaged copy is fetched again, and what waits is still there', async (t) => {
  const { app } = aWorld(t);
  const one = await app();
  await one.sync();
  one.line.isOff = true;
  one.add('Not lost');
  const folder = one.account.workspace(TEAM)?.folder.folder ?? '';
  one.account.close();
  const { writeFileSync } = await import('node:fs');
  writeFileSync(join(one.root, folder, 'cache.db'), 'x'.repeat(8192));
  await one.restart();
  assert.equal(one.waiting().length, 1);
  one.line.isOff = false;
  await one.sync();
  assert.deepEqual(one.tasks(), ['Not lost', FIRST].sort());
});

test('a queue that can’t be opened stops the sign-out and is never replaced', async (t) => {
  const { app } = aWorld(t);
  const one = await app();
  await one.sync();
  one.line.isOff = true;
  one.add('Behind a bad key');
  const folder = one.account.workspace(TEAM)?.folder.folder ?? '';
  one.account.close();
  const { rmSync } = await import('node:fs');
  rmSync(join(one.root, folder, 'outbox.key'));
  const before = readFileSync(join(one.root, folder, 'outbox.db'));
  one.line.isOff = false;
  await one.restart();
  assert.equal((await one.account.signOut()).is, 'unsent');
  assert.deepEqual(readFileSync(join(one.root, folder, 'outbox.db')), before);
});

test('nothing readable is on the disk, and This Mac is left alone', async (t) => {
  const { app } = aWorld(t);
  const folder = temporary(t);
  const mac = await aMac(t, folder);
  await mac.begin();
  const files = snapshot(join(folder, 'This Mac'));
  const one = await app('an', join(folder, 'Synced'));
  await one.sync();
  one.add('Secret plan');
  one.line.isOff = true;
  one.add('Secret queue');
  for (const [path] of Object.entries(snapshot(one.root)))
    assert.ok(
      !readFileSync(join(one.root, path)).includes('Secret'),
      `${path} says what is in it`
    );
  one.line.isOff = false;
  assert.equal((await one.account.signOut()).is, 'done');
  assert.deepEqual(snapshot(join(folder, 'This Mac')), files);
  assert.ok(mac);
});

test('what can’t be saved here is not sent either', async (t) => {
  const { app } = aWorld(t);
  const one = await app();
  await one.sync();
  const { id } = one.task(FIRST);
  one.store.change('task', id, { name: 'Kept' });
  const before = one.waiting();
  // The last step of the change fails, after the outbox has it.
  one.store.db.exec(`CREATE TEMP TABLE parent (id PRIMARY KEY);
    CREATE TEMP TABLE child (id REFERENCES parent (id) DEFERRABLE INITIALLY DEFERRED);
    CREATE TEMP TRIGGER fails AFTER UPDATE ON main.tasks BEGIN INSERT INTO child VALUES (new.id); END;`);
  assert.throws(() => one.store.change('task', id, { name: 'Never' }));
  one.store.db.exec('DROP TRIGGER fails');
  assert.deepEqual(one.waiting(), before);
  assert.deepEqual(one.tasks(), ['Kept']);
});
