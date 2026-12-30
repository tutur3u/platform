import {
  type Board,
  type Box,
  type Item,
  LEAST,
  MOST,
  SPACE,
} from '../../../../../src/shared/vision/board';

/** An item without what `settled` fills in. */
type Loose<One> = One extends Item ? Omit<One, 'v'> : never;
export type NewItem = Loose<Item>;

const same = (a: object, b: object) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The board after a step, with its versions. An item that differs from the one
 * before gets a higher `v`. So does one that comes back, also with an undo: it
 * has to be newer than its removal. What is no longer there is named in `gone`.
 */
export function settled(before: Board, items: readonly NewItem[]): Board {
  const had = new Map(before.items.map((item) => [item.id, item]));
  const left = new Map(before.gone.map(({ id, v }) => [id, v]));
  const next = items.map((item) => {
    const old = had.get(item.id);
    if (old && same({ ...old, v: 0 }, { ...item, v: 0 })) return old;
    const v = Math.max(old?.v ?? 0, left.get(item.id) ?? 0) + 1;
    // The fields keep their order, so the same item is written the same way.
    return { ...old, ...item, v } as Item;
  });
  const here = new Set(next.map(({ id }) => id));
  const gone = [
    ...before.gone.filter(({ id }) => !here.has(id)),
    ...before.items
      .filter(({ id }) => !here.has(id))
      .map(({ id, v }) => ({ id, v: v + 1 })),
  ];
  return { format: 1, items: next, gone: gone.slice(-MOST.gone) };
}

const between = (value: number, least: number, most: number) =>
  Math.round(Math.min(Math.max(value, least), most));

/** The nearest box that lies on the board. */
export function onBoard({ x, y, w, h }: Box): Box {
  const width = between(w, LEAST, SPACE.width);
  const height = between(h, LEAST, SPACE.height);
  return {
    x: between(x, 0, SPACE.width - width),
    y: between(y, 0, SPACE.height - height),
    w: width,
    h: height,
  };
}

/** A box pulled by its lower right corner. The other corner stays. */
export function pulled(box: Box, dx: number, dy: number, ratio?: number): Box {
  const room = { w: SPACE.width - box.x, h: SPACE.height - box.y };
  let w = between(box.w + dx, LEAST, room.w);
  let h = between(box.h + dy, LEAST, room.h);
  if (ratio) {
    // The larger pull counts, and the picture keeps its form.
    if (Math.abs(dx) >= Math.abs(dy)) h = w / ratio;
    else w = h * ratio;
    const fits = Math.min(1, room.w / w, room.h / h);
    const grows = Math.max(1, LEAST / (w * fits), LEAST / (h * fits));
    w = between(w * fits * grows, LEAST, room.w);
    h = between(h * fits * grows, LEAST, room.h);
  }
  return { x: box.x, y: box.y, w, h };
}

export type Corner = 'nw' | 'ne' | 'sw' | 'se';

/** A box pulled by one of its corners. The one across from it stays. */
export function pulledBy(
  corner: Corner,
  box: Box,
  dx: number,
  dy: number,
  ratio?: number
): Box {
  const [isTop, isLeft] = [corner.startsWith('n'), corner.endsWith('w')];
  // Seen in a mirror, each corner is the lower right one.
  const mirrored = ({ x, y, w, h }: Box): Box => ({
    x: isLeft ? SPACE.width - x - w : x,
    y: isTop ? SPACE.height - y - h : y,
    w,
    h,
  });
  return mirrored(
    pulled(mirrored(box), isLeft ? -dx : dx, isTop ? -dy : dy, ratio)
  );
}

/** A free corner for something new: a step beside what lies there already. */
export function placeFor(
  items: readonly Box[],
  size: { w: number; h: number },
  at?: { x: number; y: number }
): Box {
  const middle = at ?? { x: SPACE.width / 2, y: SPACE.height / 2 };
  let box = onBoard({
    ...size,
    x: middle.x - size.w / 2,
    y: middle.y - size.h / 2,
  });
  for (let step = 0; step < 20; step++) {
    const { x, y } = box;
    if (!items.some((one) => one.x === x && one.y === y)) break;
    box = onBoard({ ...box, x: x + 32, y: y + 32 });
  }
  return box;
}

export const changed = (
  board: Board,
  id: string,
  part: Partial<Item>
): Board =>
  settled(
    board,
    board.items.map((item) =>
      item.id === id ? ({ ...item, ...part } as Item) : item
    )
  );
export const added = (board: Board, items: readonly NewItem[]): Board =>
  settled(board, [...board.items, ...items]);
export const without = (board: Board, id: string): Board =>
  settled(
    board,
    board.items.filter((item) => item.id !== id)
  );
/** One layer up or down. */
export function layered(board: Board, id: string, by: 1 | -1): Board {
  const items = [...board.items];
  const from = items.findIndex((item) => item.id === id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= items.length) return board;
  items.splice(to, 0, ...items.splice(from, 1));
  return settled(board, items);
}

/** What can be undone. The versions of the board only ever go up. */
export type Steps = {
  now: Board;
  past: readonly (readonly Item[])[];
  future: readonly (readonly Item[])[];
  /** What the last step was, and when, so that typing is one step. */
  last?: { of: string; at: number };
};
const MOST_STEPS = 100;
/** Steps with the same name join if no longer pause lies between them. */
const JOINED = 1_200;

export const firstStep = (now: Board): Steps => ({ now, past: [], future: [] });

export function stepped(
  steps: Steps,
  next: Board,
  of?: string,
  at = Date.now()
): Steps {
  if (writeSame(steps.now, next)) return steps;
  const { last } = steps;
  const joins =
    of !== undefined && last?.of === of && Math.abs(at - last.at) < JOINED;
  return {
    now: next,
    past: joins
      ? steps.past
      : [...steps.past, steps.now.items].slice(-MOST_STEPS),
    future: [],
    last: of === undefined ? undefined : { of, at },
  };
}
const writeSame = (a: Board, b: Board) => a === b || same(a, b);

export function undone(steps: Steps): Steps {
  const items = steps.past.at(-1);
  if (!items) return steps;
  return {
    now: settled(steps.now, items),
    past: steps.past.slice(0, -1),
    future: [steps.now.items, ...steps.future],
  };
}
export function redone(steps: Steps): Steps {
  const [items, ...future] = steps.future;
  if (!items) return steps;
  return {
    now: settled(steps.now, items),
    past: [...steps.past, steps.now.items],
    future,
  };
}
