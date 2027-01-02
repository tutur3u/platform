import assert from 'node:assert/strict';
import test from 'node:test';
import {
  type Count,
  deleteEverything,
  type Line,
  linesOf,
  type Part,
  type PartId,
  wasTold,
} from '../src/main/this-mac/everything.ts';
import { NotAllDeleted } from '../src/main/this-mac/places.ts';

const known = (entries: number, trash = 0): Count => ({
  ...{ is: 'known', entries, trash },
});
const yes = () => true;

/** Parts that hold what a test says. A deleted one holds nothing. */
function some(held: Partial<Record<PartId, Count>>) {
  const now = new Map(Object.entries(held) as [PartId, Count][]);
  const deleted: PartId[] = [];
  const parts = [...now.keys()].map((id): Part => ({
    id,
    count: async () => now.get(id) ?? { is: 'nothing' },
    async deleteAll(mayDelete) {
      if (!mayDelete()) throw new Error('locked');
      deleted.push(id);
      now.set(id, { is: 'nothing' });
    },
  }));
  const change = (id: PartId, how: Partial<Part>) =>
    Object.assign(parts.find((part) => part.id === id) as Part, how);
  return { change, deleted, now, parts };
}

test('the question names each part that is there, always in the same order', async () => {
  const { change, parts } = some({
    ...{ drive: known(3), planners: known(12, 2) },
    ...{ finance: { is: 'nothing' }, vision: known(0) },
    ...{ habits: { is: 'unknown' }, track: known(5) },
  });
  change('track', { count: () => Promise.reject(new Error('damaged')) });
  assert.deepEqual(await linesOf(parts), [
    { id: 'planners', count: known(12, 2) },
    // It could not be read, which is not the same as empty.
    { id: 'track', count: { is: 'unknown' } },
    { id: 'habits', count: { is: 'unknown' } },
    { id: 'vision', count: known(0) },
    { id: 'drive', count: known(3) },
  ]);
  await assert.rejects(linesOf([...parts, ...parts]), /Two parts/);
});

test('whoever was told less than there is now is asked again', async () => {
  const line = (id: PartId, count: Count) => ({ id, count }) as Line;
  const told = [
    line('planners', known(2, 1)),
    line('drive', { is: 'unknown' }),
  ];
  assert.ok(wasTold(told, told));
  assert.ok(wasTold(told, []));
  assert.ok(wasTold(told, [line('planners', known(1, 1))]));
  assert.ok(wasTold(told, [line('drive', known(900))]));
  for (const now of [
    line('planners', known(3, 1)),
    line('planners', known(2, 2)),
    line('planners', { is: 'unknown' }),
    line('habits', known(0)),
  ])
    assert.equal(wasTold(told, [now]), false);

  const { deleted, now, parts } = some({ planners: known(2), drive: known(1) });
  const lines = await linesOf(parts);
  now.set('drive', known(2));
  const outcome = await deleteEverything(parts, lines, yes);
  assert.equal(outcome.is, 'changed');
  assert.deepEqual(deleted, []);
});

test('everything goes, also what a part without entries still has', async () => {
  const { deleted, parts } = some({
    ...{ planners: known(2), vision: { is: 'nothing' }, drive: known(1) },
  });
  const outcome = await deleteEverything(parts, await linesOf(parts), yes);
  assert.deepEqual(outcome, {
    ...{ is: 'done', gone: ['planners', 'drive'], left: [], kept: [] },
  });
  assert.deepEqual(deleted, ['planners', 'vision', 'drive']);
  assert.deepEqual(await linesOf(parts), []);
});

test('a part that fails says so, and the others still go', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { change, deleted, parts } = some({
    ...{ planners: known(2), habits: known(4), drive: known(1) },
  });
  change('planners', { deleteAll: () => Promise.reject(new Error('EPERM')) });
  change('habits', {
    deleteAll: () => Promise.reject(new NotAllDeleted('Files are left')),
  });
  const outcome = await deleteEverything(parts, await linesOf(parts), yes);
  assert.deepEqual(outcome, {
    ...{ is: 'done', gone: ['drive'], left: ['habits'] },
    kept: [{ id: 'planners', count: known(2) }],
  });
  assert.deepEqual(deleted, ['drive']);
});

test('a part that fails halfway is counted again, also one without entries', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { change, now, parts } = some({
    ...{ planners: known(9), finance: { is: 'nothing' }, drive: known(1) },
  });
  const fails = async () => {
    throw new Error('EPERM');
  };
  change('planners', {
    deleteAll() {
      now.set('planners', known(4));
      return fails();
    },
  });
  change('finance', { deleteAll: fails });
  change('drive', {
    deleteAll() {
      now.set('drive', { is: 'unknown' });
      return fails();
    },
  });
  const outcome = await deleteEverything(parts, await linesOf(parts), yes);
  assert.deepEqual(outcome, {
    ...{ is: 'done', gone: [], left: [] },
    kept: [
      { id: 'planners', count: known(4) },
      { id: 'finance', count: { is: 'nothing' } },
      { id: 'drive', count: { is: 'unknown' } },
    ],
  });
});

test('after the lock nothing more is deleted, and what stays is named', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { deleted, parts } = some({
    ...{ planners: known(2), habits: known(4), drive: known(1) },
  });
  const lines = await linesOf(parts);
  const outcome = await deleteEverything(parts, lines, () => !deleted.length);
  assert.deepEqual(outcome, {
    ...{ is: 'done', gone: ['planners'], left: [] },
    kept: [
      { id: 'habits', count: known(4) },
      { id: 'drive', count: known(1) },
    ],
  });
});
