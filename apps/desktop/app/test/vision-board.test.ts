import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BadBoard,
  type Board,
  type GoalItem,
  MOST,
  photosOf,
  readBoard,
  SPACE,
  wordsOf,
  writeBoard,
} from '../src/shared/vision/board.ts';
import { boardOf, goal, picture, uuid } from './vision-help.ts';

const read = (value: unknown) => readBoard(JSON.stringify(value));
const refused = (why: BadBoard['why']) => (error: unknown) =>
  error instanceof BadBoard && error.why === why;

test('a board comes back as it was written', () => {
  const board: Board = {
    ...boardOf(
      picture(1, uuid(90)),
      goal(2, { links: [{ kind: 'habit', id: 'water', name: '' }] })
    ),
    gone: [{ id: uuid(3), v: 4 }],
  };
  assert.deepEqual(readBoard(writeBoard(board)), board);
  // Whatever order its fields have, the same board is the same text.
  const turned = board.items.map(
    (item) => Object.fromEntries(Object.entries(item).reverse()) as never
  );
  assert.equal(writeBoard({ ...board, items: turned }), writeBoard(board));
  assert.deepEqual(photosOf(board), [uuid(90)]);
  assert.equal(wordsOf(board), 'A made-up hill\nGoal 2');
});

test('the name of a linked task or habit never stays on a board', () => {
  const links = [{ kind: 'habit', id: 'custom-1', name: 'My secret habit' }];
  const board = read(boardOf(goal(1, { links })));
  assert.deepEqual((board.items[0] as GoalItem).links, [
    { kind: 'habit', id: 'custom-1', name: '' },
  ]);
  assert.ok(!writeBoard(board).includes('secret'));
});

test('a board of a later app is left alone, and not taken for a broken one', () => {
  assert.throws(() => read({ format: 2, sheets: [] }), refused('newer'));
  for (const wrong of [
    null,
    [],
    {},
    { format: 0, items: [], gone: [] },
    { format: 1, items: [] },
    { format: 1, items: [], gone: [], paper: 'dots' },
  ])
    assert.throws(() => read(wrong), refused('broken'));
  assert.throws(() => readBoard('{'), refused('broken'));
});

test('an item with something unknown or outside the board is refused', () => {
  for (const more of [
    { kind: 'video' },
    { extra: 1 },
    { id: 'x' },
    { v: 0 },
    { x: -1 },
    { x: 0.5 },
    { x: SPACE.width - 399 },
    { y: SPACE.height },
    { w: 39 },
    { due: '2027-02-30' },
    { due: '30 June' },
    { progress: 101 },
    { progress: 1.5 },
    { colour: 'url(https://example.com)' },
    { links: [{ kind: 'mail', id: 'a', name: '' }] },
    { links: [{ kind: 'task', id: '../a', name: '' }] },
  ])
    assert.throws(
      () => read(boardOf(goal(1, more))),
      refused('broken'),
      JSON.stringify(more)
    );
  assert.throws(() => read(boardOf(goal(1), goal(1))), refused('broken'));
  const both = { ...boardOf(goal(1)), gone: [{ id: uuid(1), v: 2 }] };
  assert.throws(() => read(both), refused('broken'));
});

test('texts are cleaned and have an end, and so has the board', () => {
  const [item] = read(boardOf(goal(1, { title: 'a\u0000b\r\nc\ud800' }))).items;
  assert.ok(item?.kind === 'goal');
  assert.equal(item.title, 'ab\nc\ufffd');
  const many = (count: number) =>
    boardOf(...Array.from({ length: count }, (_, n) => goal(n)));
  assert.equal(read(many(MOST.items)).items.length, MOST.items);
  assert.throws(() => read(many(MOST.items + 1)), refused('too-large'));
  const long = goal(1, { title: 'x'.repeat(MOST.goal + 1) });
  assert.throws(() => read(boardOf(long)), refused('too-large'));
  const photos = (count: number) =>
    boardOf(
      ...Array.from({ length: count }, (_, n) => picture(n, uuid(1_000 + n)))
    );
  assert.equal(photosOf(read(photos(MOST.photos))).length, MOST.photos);
  assert.throws(() => read(photos(MOST.photos + 1)), refused('too-large'));
});
