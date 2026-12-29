import { type Box, SPACE } from '../../../../../src/shared/vision/board';

/** Where the board lies in the window: a point `p` of it is seen at `x + p * scale`. */
export type View = { x: number; y: number; scale: number };
type Size = { width: number; height: number };
type Point = { x: number; y: number };

const SMALLEST = 0.05;
const LARGEST = 4;
const EDGE = 40;
/** The tools float down here, in a narrow window in two rows, so nothing is laid under them. */
const TOOLS = 104;
/** One step of a button or a key. */
export const CLOSER = 1.25;
const DOTS = 40;
/** Nearer than this, dots on the screen would be a grey area. */
const LEAST_DOTS = 22;

const between = (value: number, least: number, most: number) =>
  Math.min(Math.max(value, least), most);

/** All that lies on the board. An empty one is seen as the area to start on. */
export function boundsOf(items: readonly Box[]): Box {
  if (!items.length) return { x: 0, y: 0, w: SPACE.width, h: SPACE.height };
  const x = Math.min(...items.map((one) => one.x));
  const y = Math.min(...items.map((one) => one.y));
  const right = Math.max(...items.map((one) => one.x + one.w));
  const down = Math.max(...items.map((one) => one.y + one.h));
  return { x, y, w: right - x, h: down - y };
}

/** All of it in the middle, and never larger than it is. */
export function fitted(box: Box, { width, height }: Size): View {
  const room = { w: width - 2 * EDGE, h: height - EDGE - TOOLS };
  const scale = between(
    Math.min(room.w / box.w, room.h / box.h),
    SMALLEST,
    1
  );
  return {
    x: (width - box.w * scale) / 2 - box.x * scale,
    y: EDGE + (room.h - box.h * scale) / 2 - box.y * scale,
    scale,
  };
}

/** Closer or further. What lies under this point of the window stays there. */
export function zoomed(view: View, to: number, at: Point): View {
  const scale = between(to, SMALLEST, LARGEST);
  const by = scale / view.scale;
  return {
    x: at.x - (at.x - view.x) * by,
    y: at.y - (at.y - view.y) * by,
    scale,
  };
}

export const boardPoint = ({ x, y, scale }: View, at: Point): Point => ({
  x: (at.x - x) / scale,
  y: (at.y - y) / scale,
});

/** Moved just so far that this can be seen. Its start counts if it is too large. */
export function revealed(view: View, box: Box, { width, height }: Size): View {
  const shift = (from: number, length: number, room: number) => {
    const end = from + length;
    if (end > room) from -= end - room;
    return Math.max(from, EDGE);
  };
  const { scale } = view;
  const [x, y] = [view.x + box.x * scale, view.y + box.y * scale];
  const dx = shift(x, box.w * scale, width - EDGE) - x;
  const dy = shift(y, box.h * scale, height - TOOLS) - y;
  // Less than this is only the end of a long number, and no move.
  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return view;
  return { x: view.x + dx, y: view.y + dy, scale };
}

/** So far apart are the dots on the screen. Further away there are fewer. */
export function dotsOf(scale: number): number {
  let step = DOTS * scale;
  while (step < LEAST_DOTS) step *= 2;
  return step;
}

/** What one turn of a wheel, or one move of two fingers, does. */
export function turned(
  view: View,
  turn: { dx: number; dy: number; isZoom: boolean },
  at: Point
): View {
  const { dx, dy, isZoom } = turn;
  if (!isZoom) return { ...view, x: view.x - dx, y: view.y - dy };
  // A wheel jumps by a hundred, two fingers by one or two.
  return zoomed(view, view.scale * Math.exp(between(dy, -25, 25) * -0.01), at);
}
