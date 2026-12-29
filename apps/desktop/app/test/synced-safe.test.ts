import assert from 'node:assert/strict';
import { chmodSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { OWN, TEAM } from '../src/main/dev/test-server.ts';
import { type Folder, Folders } from '../src/main/synced/folders.ts';
import { aWorld } from './synced-help.ts';

const FIRST = 'Water the plants';
type World = ReturnType<typeof aWorld>;
type App = Awaited<ReturnType<World['app']>>;

/** The folder that holds the outbox of this workspace. */
const folderOf = (one: App, workspace = TEAM) =>
  join(one.root, one.account.workspace(workspace)?.folder.folder ?? 'none');

test('a sign-out that can’t be undone lets nobody write what would be lost', async (t) => {
  const { app } = aWorld(t);
  const one = await app('an');
  await one.sync();
  const folder = folderOf(one);
  const left = await one.account.signOut(() => {
    // The mark is written, and can't be taken away again.
    chmodSync(folder, 0o500);
    throw new Error('The disk is full');
  });
  const names = readdirSync(folder);
  chmodSync(folder, 0o700);
  assert.equal(left.is, 'unsent');
  assert.ok(names.includes('leaving'));
  assert.equal(one.account.workspace(TEAM)?.store, null, 'it stays shut');
  await one.sync();
  assert.ok(!readdirSync(folder).includes('leaving'));
  one.line.isOff = true;
  one.add('Written after it');
  await one.restart();
  assert.ok(one.tasks().includes('Written after it'));
});

test('a marked folder with work in it is never deleted', async (t) => {
  const { app } = aWorld(t);
  const one = await app('an');
  await one.sync();
  one.line.isOff = true;
  one.add('Only here');
  const folder = folderOf(one);
  one.account.close();
  writeFileSync(join(folder, 'leaving'), '');
  await one.restart();
  assert.ok(one.tasks().includes('Only here'));
  assert.ok(!readdirSync(folder).includes('leaving'));
});

test('a folder that is readable again counts before a sign-out, listed or not', async (t) => {
  for (const isListed of [true, false]) {
    const { app, server } = aWorld(t);
    const one = await app('an');
    await one.sync();
    one.line.isOff = true;
    const own = one.account.workspace(OWN)?.store;
    own?.add('list', {
      ...{ name: 'Only on this disk', status: 'not_started', colour: 'BLUE' },
    });
    const owner = join(folderOf(one, OWN), 'owner');
    const good = readFileSync(owner);
    writeFileSync(owner, 'noise');
    await one.restart();
    assert.equal(one.account.workspace(OWN), null);
    writeFileSync(owner, good);
    if (!isListed) server.setMember(OWN, 'an', false);
    one.line.isOff = false;
    const left = await one.account.signOut();
    const there = JSON.stringify(server.state.spaces[OWN]);
    assert.equal(left.is, isListed ? 'done' : 'unsent');
    assert.equal(there.includes('Only on this disk'), isListed);
    if (!isListed)
      assert.equal(
        one.account.workspace(OWN)?.problems()[0]?.mine.name,
        'Only on this disk'
      );
  }
});

test('an answer that got lost before the access did is no refusal', async (t) => {
  const { app, server } = aWorld(t);
  const one = await app('an');
  await one.sync();
  one.line.losesAnswer = true;
  one.add('It arrived');
  await one.sync();
  one.line.losesAnswer = false;
  one.add('It did not');
  server.setMember(TEAM, 'an', false);
  await one.sync();
  assert.ok(JSON.stringify(server.state.spaces[TEAM]).includes('It arrived'));
  assert.deepEqual(
    one.problems().map(({ mine }) => mine.name),
    ['It did not']
  );
});

test('a choice made too late never throws the person’s own words away', async (t) => {
  const { app, server } = aWorld(t);
  const [one, two] = [await app('an'), await app('binh')];
  await one.sync();
  await two.sync();
  const { id } = one.task(FIRST);
  one.store.change('task', id, { name: 'June' });
  two.store.change('task', id, { name: 'July' });
  await two.sync();
  await one.sync();
  const [shown] = one.problems();
  assert.equal(one.choose(shown, 'discard'), false, 'there are two versions');
  // The access ends while the two versions are on the screen.
  server.setMember(TEAM, 'an', false);
  await one.sync();
  assert.equal(one.problems()[0]?.is, 'refused');
  for (const keep of ['mine', 'theirs', 'discard'] as const)
    assert.equal(one.choose(shown, keep), false, keep);
  assert.equal(one.problems()[0]?.mine.name, 'June');
  for (const keep of ['mine', 'theirs'] as const)
    assert.equal(one.choose(one.problems()[0], keep), false, keep);
  assert.equal(one.choose(one.problems()[0], 'discard'), true);
  assert.deepEqual(one.problems(), []);
});

test('a choice counts only for the words that were on the card', async (t) => {
  const { app } = aWorld(t);
  const [one, two] = [await app('an'), await app('binh')];
  await one.sync();
  await two.sync();
  const { id } = one.task(FIRST);
  one.store.change('task', id, { name: 'June' });
  two.store.change('task', id, { name: 'July' });
  await two.sync();
  await one.sync();
  const [june] = one.problems();
  // Still two versions under the same ID, and other words in one of them.
  one.store.change('task', id, { name: 'August' });
  const [august] = one.problems();
  assert.deepEqual([august?.id, august?.is], [june?.id, 'conflict']);
  for (const keep of ['theirs', 'mine'] as const)
    assert.equal(one.choose(june, keep), false, keep);
  assert.equal(one.problems()[0]?.mine.name, 'August');
  assert.equal(one.choose(august, 'theirs'), true);
  assert.deepEqual([one.tasks(), one.problems()], [['July'], []]);
});

test('while its files are opened anew a workspace is closed, and nothing fails', async (t) => {
  const { app } = aWorld(t);
  const one = await app('an');
  const real = Folders.prototype.open;
  let count = 0;
  let held = 0;
  t.mock.method(
    Folders.prototype,
    'open',
    async function (this: Folders, folder: Folder) {
      // The second time is after the files were closed.
      if (++count > 1) {
        await wait(5);
        const { account } = one;
        assert.ok(account.names().length > 0);
        for (const space of account.workspaces()) {
          if (space.folder.folder !== folder.folder) continue;
          held++;
          assert.deepEqual(
            [space.store, space.isReady, space.isOver, space.isSent()],
            [null, false, false, false]
          );
          assert.deepEqual(space.problems(), []);
        }
      }
      return real.call(this, folder);
    }
  );
  await one.sync();
  assert.ok(held > 0, 'it was looked at meanwhile');
  assert.deepEqual(one.tasks(), [FIRST]);
});

test('a deletion that is asked about shows what somebody else wrote', async (t) => {
  const { app } = aWorld(t);
  const [one, two] = [await app('an'), await app('binh')];
  await one.sync();
  await two.sync();
  const { id } = one.task(FIRST);
  two.store.change('task', id, { description: 'Only the roses' });
  await two.sync();
  one.store.remove('task', id);
  await one.sync();
  const [problem] = one.problems();
  assert.deepEqual(problem?.changed, ['description']);
  assert.equal(problem?.theirs?.description, 'Only the roses');
});
