import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sideListOf } from '../src/main/side/check.ts';
import type { ListRow } from '../src/page/api.ts';
import { tasksSide } from '../src/page/tasklists.ts';
import { textFor } from '../src/page/text.ts';

const row = (id: string, status: string, open = 0): ListRow =>
  ({ id, name: `Name ${id}`, status, colour: 'GRAY', open }) as ListRow;
const lists = [row('a', 'not_started', 3), row('b', 'done')];
const side = (more: Partial<Parameters<typeof tasksSide>[0]> = {}) =>
  tasksSide(
    { lists, counts: { open: 3, done: 1 }, at: 'open', ...more },
    textFor('en')
  );
const ids = (list = side()) =>
  list.groups.map(({ rows }) => rows.map(({ id }) => id));

test('the lists stand between what is open and the trash', () => {
  assert.deepEqual(ids(), [['open', 'done'], ['a', 'new'], ['trash']]);
});

test('a done list is shown while it is open or still holds something', () => {
  assert.deepEqual(ids(side({ at: 'b' }))[1], ['a', 'b', 'new']);
  const held = [row('b', 'done', 1)];
  assert.deepEqual(ids(side({ lists: held }))[1], ['b', 'new']);
});

test('nothing is shown as empty while the lists are being read', () => {
  const list = side({ lists: null });
  assert.equal(list.isLoading, true);
  assert.deepEqual(list.groups, []);
});

test('the main process takes it in both languages, and only for Tasks', () => {
  for (const language of ['en', 'vi'] as const) {
    const list = tasksSide(
      { lists, counts: { open: 3, done: 1 }, at: 'a' },
      textFor(language)
    );
    assert.ok(sideListOf(list, 'tasks'));
    assert.equal(sideListOf(list, 'calendar'), null);
  }
});

test('only the lists of a person can be renamed or deleted', () => {
  const withMenu = side().groups.flatMap(({ rows }) =>
    rows.filter(({ menu }) => menu).map(({ id }) => id)
  );
  assert.deepEqual(withMenu, ['a']);
});

test('four fixed rows and the selected list fit even with 2,000 lists', () => {
  const lists = Array.from({ length: 2_000 }, (_, i) =>
    row('id-' + i, 'not_started')
  );
  const list = side({ lists, at: 'id-1999' });
  assert.ok(sideListOf(list, 'tasks'));
  assert.ok(list.hint);
  assert.ok(list.groups[1]?.rows.some(({ id }) => id === 'id-1999'));
});
