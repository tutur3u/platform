import { expect, test } from 'bun:test';
import {
  type Board,
  emptyBoard,
  LEAST,
  readBoard,
  SPACE,
  writeBoard,
} from '../../src/shared/vision/board';
import {
  added,
  changed,
  firstStep,
  layered,
  type NewItem,
  onBoard,
  placeFor,
  pulled,
  redone,
  stepped,
  undone,
  without,
} from '../src/ui/routes/vision/edit';
import {
  scaleAt,
  stepFrom,
  WHOLE,
  wholeIn,
} from '../src/ui/routes/vision/use-scale';

const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const text = (n: number, more: object = {}): NewItem =>
  ({
    kind: 'text',
    id: uuid(n),
    ...{ x: 100, y: 100, w: 200, h: 100 },
    ...{ text: `${n}`, size: 'm', colour: 'plain' },
    ...more,
  }) as NewItem;
const versions = ({ items }: Board) => items.map(({ id, v }) => [id.at(-1), v]);
/** What the store would keep is what the page has. */
const kept = (board: Board) =>
  expect(readBoard(writeBoard(board))).toEqual(board);

test('only what changed gets a new version, and what goes is named', () => {
  const two = added(emptyBoard(), [text(1), text(2)]);
  expect(versions(two)).toEqual([
    ['1', 1],
    ['2', 1],
  ]);
  const moved = changed(two, uuid(2), { x: 150 });
  expect(versions(moved)).toEqual([
    ['1', 1],
    ['2', 2],
  ]);
  expect(changed(moved, uuid(2), { x: 150 }).items).toEqual(moved.items);
  const one = without(moved, uuid(2));
  expect(one.gone).toEqual([{ id: uuid(2), v: 3 }]);
  for (const board of [two, moved, one]) kept(board);
});

test('undo and redo bring back the content, and versions only go up', () => {
  let steps = firstStep(emptyBoard());
  steps = stepped(steps, added(steps.now, [text(1)]));
  steps = stepped(steps, changed(steps.now, uuid(1), { x: 300 }));
  steps = stepped(steps, without(steps.now, uuid(1)));
  steps = undone(steps);
  expect(steps.now.gone).toEqual([]);
  expect(steps.now.items[0]).toMatchObject({ x: 300, v: 4 });
  steps = undone(steps);
  expect(steps.now.items[0]).toMatchObject({ x: 100, v: 5 });
  steps = undone(steps);
  expect(steps.now.items).toEqual([]);
  expect(undone(steps)).toBe(steps);
  steps = redone(redone(redone(steps)));
  expect(steps.now.items).toEqual([]);
  expect(redone(steps)).toBe(steps);
  steps = undone(steps);
  expect(steps.now.items[0]).toMatchObject({ x: 300 });
  kept(steps.now);
  // A new step leaves no way forward.
  steps = stepped(steps, changed(steps.now, uuid(1), { x: 1 }));
  expect(steps.future).toEqual([]);
});

test('typing in one field is one step, and a pause begins another', () => {
  let steps = stepped(
    firstStep(emptyBoard()),
    added(emptyBoard(), [text(1)])
  );
  const type = (words: string, at: number, of = 'text 1') => {
    steps = stepped(
      steps,
      changed(steps.now, uuid(1), { text: words }),
      of,
      at
    );
  };
  type('a', 1_000);
  type('ab', 1_500);
  type('abc', 2_000);
  expect(steps.past).toHaveLength(2);
  type('abcd', 9_000);
  type('abcde', 9_100, 'colour 1');
  expect(steps.past).toHaveLength(4);
  // Nothing changed, so nothing can be undone for it.
  type('abcde', 9_200);
  expect(steps.past).toHaveLength(4);
});

test('nothing leaves the board, however far it is pulled', () => {
  expect(onBoard({ x: -50, y: 5_000, w: 200, h: 100 })).toEqual({
    ...{ x: 0, y: SPACE.height - 100 },
    ...{ w: 200, h: 100 },
  });
  const box = { x: 1_500, y: 900, w: 80, h: 60 };
  expect(pulled(box, 9_999, 9_999)).toEqual({ ...box, w: 100, h: 100 });
  expect(pulled(box, -9_999, -9_999)).toEqual({ ...box, w: LEAST, h: LEAST });
  for (const [dx, dy] of [
    [500, 10],
    [-500, 3],
    [2, 700],
    [1, -700],
  ] as const) {
    const next = pulled(box, dx, dy, 80 / 60);
    expect(next.w / next.h).toBeCloseTo(80 / 60, 1);
    expect(onBoard(next)).toEqual(next);
  }
});

test('something new lies beside what is there, and layers change places', () => {
  const size = { w: 200, h: 100 };
  const first = placeFor([], size);
  expect(first).toEqual({ x: 700, y: 450, ...size });
  expect(placeFor([first], size)).toEqual({ x: 732, y: 482, ...size });
  expect(placeFor([], size, { x: 0, y: 0 })).toEqual({ x: 0, y: 0, ...size });
  const three = added(emptyBoard(), [text(1), text(2), text(3)]);
  const order = ({ items }: Board) => items.map(({ id }) => id.at(-1)).join('');
  expect(order(layered(three, uuid(1), 1))).toBe('213');
  expect(order(layered(three, uuid(3), -1))).toBe('132');
  expect(layered(three, uuid(3), 1)).toBe(three);
});

test('in a narrow window the board can be read first, and fits in one step', () => {
  const narrow = wholeIn(400, 700);
  expect(SPACE.width * scaleAt(narrow, WHOLE)).toBeLessThanOrEqual(400);
  expect(scaleAt(narrow, 0)).toBeGreaterThan(narrow);
  expect(stepFrom(narrow, 0, -1)).toBe(WHOLE);
  expect(stepFrom(narrow, WHOLE, 1)).toBe(0);
  // In a large one both are the same, so no button does nothing.
  const large = wholeIn(1400, 900);
  expect(scaleAt(large, WHOLE)).toBe(scaleAt(large, 0));
  expect(stepFrom(large, 0, -1)).toBeUndefined();
  expect(stepFrom(large, WHOLE, 1)).toBe(1);
  expect(stepFrom(large, 4, 1)).toBeUndefined();
  expect(wholeIn(10, 10)).toBeGreaterThan(0);
});
