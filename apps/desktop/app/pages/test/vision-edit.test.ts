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
  pulledBy,
  redone,
  stepped,
  undone,
  without,
} from '../src/ui/routes/vision/edit';
import {
  boardPoint,
  boundsOf,
  dotsOf,
  fitted,
  revealed,
  turned,
  zoomed,
} from '../src/ui/routes/vision/view';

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

test('pulled by any corner, the one across from it stays', () => {
  const box = { x: 400, y: 300, w: 200, h: 100 };
  const right = box.x + box.w;
  const down = box.y + box.h;
  expect(pulledBy('se', box, 30, 20)).toEqual({ ...box, w: 230, h: 120 });
  expect(pulledBy('nw', box, -30, -20)).toEqual({
    ...{ x: 370, y: 280, w: 230, h: 120 },
  });
  expect(pulledBy('ne', box, 30, -20)).toEqual({
    ...{ x: 400, y: 280, w: 230, h: 120 },
  });
  expect(pulledBy('sw', box, -30, 20)).toEqual({
    ...{ x: 370, y: 300, w: 230, h: 120 },
  });
  for (const [dx, dy] of [
    [-9_999, -9_999],
    [9_999, 9_999],
    [-70, 5],
  ] as const) {
    const next = pulledBy('nw', box, dx, dy, 2);
    expect([next.x + next.w, next.y + next.h]).toEqual([right, down]);
    expect(next.w / next.h).toBeCloseTo(2, 1);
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

test('a board opens with everything on it in sight, clear of the tools', () => {
  const all = [
    { x: 0, y: 0, w: 40, h: 40 },
    { x: 1_200, y: 900, w: 400, h: 100 },
  ];
  expect(boundsOf(all)).toEqual({ x: 0, y: 0, w: 1_600, h: 1_000 });
  expect(boundsOf([])).toEqual({ x: 0, y: 0, w: 1_600, h: 1_000 });
  for (const [width, height] of [
    [1_400, 900],
    [400, 700],
    [900, 300],
  ] as const) {
    const { x, y, scale } = fitted(boundsOf(all), { width, height });
    for (const one of all) {
      expect(x + one.x * scale).toBeGreaterThanOrEqual(39);
      expect(y + one.y * scale).toBeGreaterThanOrEqual(39);
      expect(x + (one.x + one.w) * scale).toBeLessThanOrEqual(width - 39);
      expect(y + (one.y + one.h) * scale).toBeLessThanOrEqual(height - 103);
    }
  }
  // Something small isn't blown up, and no window is too small.
  const size = { width: 1_400, height: 900 };
  expect(fitted({ x: 500, y: 500, w: 100, h: 100 }, size).scale).toBe(1);
  expect(fitted(boundsOf(all), { width: 5, height: 5 }).scale).toBeGreaterThan(0);
});

test('zooming keeps the place under the pointer, and has an end', () => {
  const at = { x: 300, y: 200 };
  let view = { x: 17, y: -40, scale: 0.8 };
  const before = boardPoint(view, at);
  for (const to of [1.7, 0.3, 1]) {
    view = zoomed(view, to, at);
    expect(view.scale).toBe(to);
    expect(boardPoint(view, at).x).toBeCloseTo(before.x);
    expect(boardPoint(view, at).y).toBeCloseTo(before.y);
  }
  expect(zoomed(view, 99, at).scale).toBe(4);
  expect(zoomed(view, 0, at).scale).toBe(0.05);
  const turn = { dx: 5, dy: 9, isZoom: false };
  expect(turned(view, turn, at)).toEqual({ x: view.x - 5, y: view.y - 9, scale: 1 });
  expect(turned(view, { ...turn, isZoom: true }, at).scale).toBeLessThan(1);
  // A wheel that jumps doesn't throw one off the board.
  const jump = turned(view, { dx: 0, dy: 900, isZoom: true }, at);
  expect(jump.scale).toBeGreaterThan(0.7);
});

test('the keyboard brings into sight what it reaches, and no more', () => {
  const size = { width: 800, height: 600 };
  const view = { x: 0, y: 0, scale: 1 };
  const seen = { x: 100, y: 100, w: 200, h: 100 };
  expect(revealed(view, seen, size)).toEqual(view);
  expect(revealed(view, { ...seen, x: 700 }, size).x).toBe(-140);
  expect(revealed(view, { ...seen, x: -300 }, size).x).toBe(340);
  expect(revealed(view, { ...seen, y: 500 }, size).y).toBe(-104);
  // A long number is no move, so a board that fits goes on to fit.
  for (let width = 401; width < 1_400; width += 7) {
    const box = { x: 13, y: 7, w: 1_171, h: 613 };
    const whole = fitted(box, { width, height: 611 });
    expect(revealed(whole, box, { width, height: 611 })).toBe(whole);
  }
  // Of what is larger than the window, the start is seen.
  expect(revealed(view, { x: 0, y: 0, w: 2_000, h: 100 }, size).x).toBe(40);
  for (const scale of [0.05, 0.3, 1, 4])
    expect(dotsOf(scale)).toBeGreaterThanOrEqual(22);
});
