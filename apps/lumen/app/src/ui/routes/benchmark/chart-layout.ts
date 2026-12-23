/** Where everything in the chart stands, in pixels. It draws nothing itself. */
export type Metric = 'cost' | 'speed';

export interface ChartPoint {
  id: string;
  name: string;
  /** What it costs, or how fast it is. `null` for a model that costs nothing, which has a lane of its own. */
  value: number | null;
  share: number;
  low: number;
  high: number;
}

/** The text of each amount on the lower axis, and of the lane for what costs nothing. Its length decides how many there is room for. */
export interface AxisText { tick: (value: number) => string; free: string }

interface Label { x: number; y: number; end: boolean }
export interface Placed extends ChartPoint { x: number; y: number; top: number; bottom: number; label: Label | null; /** Where a press or a pointer means this dot: every place nearer to it than to any other. */ area: string }

const LEFT = 42, RIGHT = 14, TOP = 24, BOTTOM = 42;
const LETTER = 6.4, LINE = 14, GAP = 9, REACH = 22;

/** Ticks at round amounts, as many as there is room for. */
function logTicks(low: number, high: number, fits: (ticks: number[]) => boolean): number[] {
  for (const steps of [[1, 2, 5], [1, 3], [1]]) {
    const found: number[] = [];
    for (let power = Math.floor(Math.log10(low)); power <= Math.ceil(Math.log10(high)); power += 1) {
      // Written as text first, so that 3 thousandths are 0.003 and not almost.
      for (const step of steps) { const tick = Number(`${step}e${power}`); if (tick >= low && tick <= high) found.push(tick); }
    }
    if (fits(found) || steps.length === 1) return found;
  }
  return [];
}

function evenTicks(high: number, most: number): number[] {
  const rough = high / Math.max(1, most), power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((each) => each * power).find((each) => each >= rough) ?? 10 * power;
  return Array.from({ length: Math.floor(high / step + 1e-9) + 1 }, (_, index) => index * step);
}

/** The square around a dot, cut in the middle between it and each other dot. */
function areaOf(points: readonly { x: number; y: number }[], at: number): string {
  const own = points[at]!;
  let corners = [[-REACH, -REACH], [REACH, -REACH], [REACH, REACH], [-REACH, REACH]].map(([x, y]) => ({ x: own.x + x!, y: own.y + y! }));
  for (const [index, other] of points.entries()) {
    if (index === at) continue;
    // Two dots in one place share it, one the left half and one the right.
    const together = Math.hypot(other.x - own.x, other.y - own.y) < 1, dx = together ? index - at : other.x - own.x, dy = together ? 0 : other.y - own.y;
    const middle = { x: (own.x + other.x) / 2, y: (own.y + other.y) / 2 };
    /** Above zero on the side of the other dot. */
    const side = (corner: { x: number; y: number }) => (corner.x - middle.x) * dx + (corner.y - middle.y) * dy;
    corners = corners.flatMap((corner, nth) => {
      const next = corners[(nth + 1) % corners.length]!, one = side(corner), two = side(next), share = one / (one - two);
      return [...one <= 0 ? [corner] : [], ...one * two < 0 ? [{ x: corner.x + (next.x - corner.x) * share, y: corner.y + (next.y - corner.y) * share }] : []];
    });
  }
  return corners.map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
}

/**
 * Names beside their dots, where they touch no other name, dot or range, and not the line around a lane. One
 * without such a place is left out: pointing at its dot shows it, and the table has them all.
 */
function placeLabels(points: Placed[], width: number, bottom: number, rows: readonly { y: number }[], walls: readonly number[]) {
  type Box = { left: number; right: number; top: number; bottom: number };
  const meets = (a: Box, b: Box) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  const taken = [...points.flatMap(({ x, y, top, bottom: end }): Box[] => [{ left: x - 7, right: x + 7, top: y - 7, bottom: y + 7 }, { left: x - 2, right: x + 2, top, bottom: end }]),
    ...walls.map((x): Box => ({ left: x - 2, right: x + 2, top: 0, bottom }))];
  for (const point of points) {
    const wide = point.name.length * LETTER;
    let best: { label: Label; box: Box; price: number } | undefined;
    for (const end of [false, true]) for (const shift of [0, -LINE, LINE]) {
      const x = point.x + (end ? -GAP : GAP), y = point.y + shift;
      const box = { left: end ? x - wide : x, right: end ? x : x + wide, top: y - LINE / 2, bottom: y + LINE / 2 };
      if (box.left < LEFT + 2 || box.right > width - 2 || box.top < TOP - 8 || box.bottom > bottom || taken.some((other) => meets(box, other))) continue;
      // Off the lines of the scale too, where there is a choice.
      const price = Math.abs(shift) + (end ? 3 : 0) + (rows.some((row) => Math.abs(row.y - y) < 6) ? 15 : 0);
      if (!best || price < best.price) best = { label: { x, y, end }, box, price };
    }
    if (best) { point.label = best.label; taken.push(best.box); }
  }
}

export function layoutChart(points: readonly ChartPoint[], { metric, width, height, text }: { metric: Metric; width: number; height: number; text: AxisText }) {
  const right = width - RIGHT, bottom = height - BOTTOM;
  // The scale of right answers need not begin at zero: a dot shows a place, not a length.
  const floor = Math.max(0, Math.floor(Math.min(...points.map(({ low }) => low)) * 10 + 1e-9) / 10), step = 1 - floor > 0.5 ? 0.2 : 0.1;
  const y = (share: number) => bottom - (share - floor) / (1 - floor) * (bottom - TOP);
  const rows = Array.from({ length: Math.floor((1 - floor) / step + 1e-9) + 1 }, (_, index) => 1 - index * step).map((value) => ({ value, y: y(value) }));

  const free = points.filter(({ value }) => value === null), priced = points.flatMap(({ value }) => value === null ? [] : [value]);
  const lane = !free.length ? null : { left: LEFT, right: priced.length ? LEFT + Math.max(text.free.length * LETTER + 8, Math.min(200, (right - LEFT) * 0.3)) : right };
  const start = lane && priced.length ? lane.right + 14 : LEFT;
  const low = metric === 'cost' ? Math.min(...priced) / 1.6 : 0, high = Math.max(...priced) * (metric === 'cost' ? 1.6 : 1.1);
  const x = (value: number) => start + (metric === 'cost' ? Math.log(value / low) / Math.log(high / low) : value / high) * (right - start);
  /** The room an amount takes, with some air around it. */
  const half = (value: number) => text.tick(value).length * LETTER / 2 + 5;
  const apart = (one: number, two: number) => x(one) + half(one) <= x(two) - half(two), inside = (value: number) => x(value) - half(value) >= (lane && priced.length ? lane.right : 0) && x(value) + half(value) <= width + 5;
  const ticks = !priced.length ? [] : metric === 'cost' ? logTicks(low, high, (found) => found.filter(inside).every((tick, nth, all) => !nth || apart(all[nth - 1]!, tick))) : evenTicks(high, Math.floor((right - start) / (half(high) * 2)));
  // One that would still touch the one before it is left out.
  const columns = ticks.filter(inside).reduce<number[]>((kept, tick) => !kept.length || apart(kept.at(-1)!, tick) ? [...kept, tick] : kept, []).map((value) => ({ value, x: x(value) }));

  const placed = points.map((point): Placed => ({
    ...point, label: null, area: '', y: y(point.share), top: y(point.high), bottom: y(point.low),
    // Side by side in their own lane, where the place from left to right says nothing.
    x: point.value === null && lane ? lane.left + (free.indexOf(point) + 0.5) / free.length * (lane.right - lane.left) : x(point.value ?? low),
  }));
  for (const [at, point] of placed.entries()) point.area = areaOf(placed, at);
  placeLabels(placed, width, bottom, rows, lane && priced.length ? [lane.right + 7] : []);
  return { left: LEFT, right, top: TOP, bottom, start, lane, rows, columns, points: placed, y };
}
