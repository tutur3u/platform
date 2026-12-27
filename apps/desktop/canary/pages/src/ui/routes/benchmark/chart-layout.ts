/** Where everything in the chart stands, in pixels. It draws nothing itself. */
export type Metric = 'speed' | 'cost' | 'memory';

/** Half the width of a mark. */
export const MARK = 14;
/** Half the width of the small dot on the exact place of a mark that stands aside. */
export const PLACE = 3;

export interface ChartPoint {
  id: string;
  name: string;
  /** Said after the name, or under it where there is no room beside it. */
  note?: string;
  /** What it costs, how fast it is or how much memory it takes. `null` for a model that costs nothing, which has a lane of its own. */
  value: number | null;
  share: number;
  low: number;
  high: number;
}

/** The text of each amount on the lower axis, and of the lane for what costs nothing. Its length decides how many there is room for. */
export interface AxisText { tick: (value: number) => string; free: string; /** What the lower axis shows, written under it. */ title: string }

interface Label { x: number; y: number; end: boolean; /** One, or two with the note under the name. `y` is the middle of them. */ lines: string[] }
export interface Placed extends ChartPoint { x: number; y: number; top: number; bottom: number; /** Where its mark stands: there too, or aside where it would cover another. */ mark: { x: number; y: number }; label: Label | null; /** Others whose marks touch this one, so that a press may not mean one of them alone. */ touching: string[]; /** Where a press or a pointer means this mark: every place nearer to it than to any other. */ area: string }

const LEFT = 42, RIGHT = 14, TOP = 30, BOTTOM = 42;
/** The height of one line of a name. */
export const LINE = 14;
const LETTER = 6.4, GAP = MARK + 6, REACH = 24;

/**
 * Ticks at round amounts: the finest steps that fit whole. Where none do with at least two amounts, those of
 * the steps that keep the most of theirs, and at last the lowest and the highest amount themselves.
 */
function logTicks(low: number, high: number, ends: readonly [number, number], fitting: (ticks: readonly number[]) => { inside: number[]; kept: number[] }): number[] {
  let most: number[] = [];
  for (const steps of [[1, 2, 5], [1, 3], [1]]) {
    const found: number[] = [];
    for (let power = Math.floor(Math.log10(low)); power <= Math.ceil(Math.log10(high)); power += 1) {
      // Written as text first, so that 3 thousandths are 0.003 and not almost.
      for (const step of steps) { const tick = Number(`${step}e${power}`); if (tick >= low && tick <= high) found.push(tick); }
    }
    const { inside, kept } = fitting(found);
    if (kept.length > 1 && kept.length === inside.length) return kept;
    if (kept.length >= most.length) most = kept;
  }
  if (most.length > 1) return most;
  const both = fitting(ends).kept;
  return both.length > 1 ? both : most;
}

function evenTicks(high: number, most: number): number[] {
  const rough = high / Math.max(1, most), power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((each) => each * power).find((each) => each >= rough) ?? 10 * power;
  return Array.from({ length: Math.floor(high / step + 1e-9) + 1 }, (_, index) => index * step);
}

/** The square around a mark, cut in the middle between it and each other mark. */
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

const between = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Marks on their places, as long as none covers another or its place. The rest stand aside, as near as there is
 * room, and a line leads from each to its place. Where there is no room at all, a mark stays and touches others.
 */
function placeMarks(points: readonly Placed[], within: (point: Placed) => { left: number; right: number }, bottom: number) {
  const apart = 2 * MARK + 2, clear = MARK + PLACE + 2, set: Placed[] = [], rest: Placed[] = [];
  for (const point of points) (points.some((other) => other !== point && between(point, other) < apart) ? rest : set).push(point);
  for (const point of rest) {
    const free = (at: { x: number; y: number }, own: boolean) => set.every(({ mark }) => between(at, mark) >= apart) && points.every((other) => other === point && !own || between(at, other) >= clear);
    if (!free(point, false)) {
      const { left, right } = within(point);
      let best: { x: number; y: number } | undefined, least = Infinity;
      for (let far = clear; far <= 150 && far < least; far += 5) for (let turn = 0; turn < 24; turn += 1) {
        const angle = turn * Math.PI / 12, at = { x: point.x + far * Math.cos(angle), y: point.y + far * Math.sin(angle) };
        if (at.x < left || at.x > right || at.y < MARK + 2 || at.y > bottom - MARK || !free(at, true)) continue;
        // Its line under another mark would seem to lead there.
        const crossed = set.filter(({ mark }) => [0.25, 0.5, 0.75].some((part) => between({ x: point.x + (at.x - point.x) * part, y: point.y + (at.y - point.y) * part }, mark) < MARK + 1)).length;
        if (far + crossed * 40 < least) { least = far + crossed * 40; best = at; }
      }
      if (best) point.mark = best;
    }
    set.push(point);
  }
}

/**
 * Names beside their marks, where they touch no other name, dot or range, and not the line around a lane. A note
 * goes under its name where both do not fit in one line. One
 * without such a place is left out: pointing at its mark shows it, and the table has them all.
 */
function placeLabels(points: Placed[], width: number, bottom: number, rows: readonly { y: number }[], walls: readonly number[]) {
  type Box = { left: number; right: number; top: number; bottom: number };
  const meets = (a: Box, b: Box) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  const taken = [...points.flatMap(({ x, y, mark, top, bottom: end }): Box[] => [{ left: mark.x - MARK - 1, right: mark.x + MARK + 1, top: mark.y - MARK - 1, bottom: mark.y + MARK + 1 }, { left: x - 2, right: x + 2, top, bottom: end },
    // The small dot and the line to it.
    ...Array.from({ length: 13 }, (_, step): Box => { const at = { x: x + (mark.x - x) * step / 12, y: y + (mark.y - y) * step / 12 }, half = step ? 2 : PLACE + 1; return { left: at.x - half, right: at.x + half, top: at.y - half, bottom: at.y + half }; })]),
    ...walls.map((x): Box => ({ left: x - 2, right: x + 2, top: 0, bottom }))];
  for (const point of points) {
    let best: { label: Label; box: Box; price: number } | undefined;
    for (const lines of point.note ? [[`${point.name}, ${point.note}`], [`${point.name},`, point.note]] : [[point.name]]) for (const end of [false, true]) for (const step of [0, -1, 1]) {
      const wide = Math.max(...lines.map(({ length }) => length)) * LETTER, tall = lines.length * LINE, shift = step * (tall + LINE) / 2;
      const x = point.mark.x + (end ? -GAP : GAP), y = point.mark.y + shift;
      const box = { left: end ? x - wide : x, right: end ? x : x + wide, top: y - tall / 2, bottom: y + tall / 2 };
      if (box.left < LEFT + 2 || box.right > width - 2 || box.top < TOP - 8 || box.bottom > bottom || taken.some((other) => meets(box, other))) continue;
      // Off the lines of the scale too, where there is a choice.
      const price = Math.abs(shift) + (end ? 3 : 0) + (lines.length - 1) * 50 + (rows.some((row) => Math.abs(row.y - y) < 6) ? 15 : 0);
      if (!best || price < best.price) best = { label: { x, y, end, lines }, box, price };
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
  const lane = !free.length ? null : { left: LEFT, right: priced.length ? LEFT + Math.max(text.free.length * LETTER + 8, Math.min(Math.max(200, free.length * (2 * MARK + 6)), (right - LEFT) * 0.35)) : right };
  const start = lane && priced.length ? lane.right + 14 : LEFT;
  const low = metric === 'cost' ? Math.min(...priced) / 1.6 : 0, high = Math.max(...priced) * (metric === 'cost' ? 1.6 : 1.1);
  const x = (value: number) => start + (metric === 'cost' ? Math.log(value / low) / Math.log(high / low) : value / high) * (right - start);
  /** The room an amount takes, with some air around it. */
  const half = (value: number) => text.tick(value).length * LETTER / 2 + 5;
  const apart = (one: number, two: number) => x(one) + half(one) <= x(two) - half(two), inside = (value: number) => x(value) - half(value) >= (lane && priced.length ? lane.right : 0) && x(value) + half(value) <= width + 4;
  /** The amounts that stay inside, and those left when one that would touch the one before it is taken out. */
  const fitting = (ticks: readonly number[]) => {
    const within = ticks.filter(inside);
    return { inside: within, kept: within.reduce<number[]>((kept, tick) => !kept.length || apart(kept.at(-1)!, tick) ? [...kept, tick] : kept, []) };
  };
  const ticks = !priced.length ? [] : metric === 'cost' ? logTicks(low, high, [Math.min(...priced), Math.max(...priced)], fitting) : fitting(evenTicks(high, Math.floor((right - start) / (half(high) * 2)))).kept;
  const columns = ticks.map((value) => ({ value, x: x(value) }));

  const placed = points.map((point): Placed => ({
    ...point, label: null, area: '', touching: [], mark: { x: 0, y: 0 }, y: y(point.share), top: y(point.high), bottom: y(point.low),
    // Side by side in their own lane, where the place from left to right says nothing.
    x: point.value === null && lane ? lane.left + (free.indexOf(point) + 0.5) / free.length * (lane.right - lane.left) : x(point.value ?? low),
  }));
  for (const point of placed) point.mark = { x: point.x, y: point.y };
  placeMarks(placed, ({ value }) => value === null && lane ? lane : { left: start, right }, bottom);
  const marks = placed.map(({ mark }) => mark);
  for (const [at, point] of placed.entries()) {
    point.area = areaOf(marks, at);
    point.touching = placed.filter((other) => other !== point && between(other.mark, point.mark) < 2 * MARK).map(({ id }) => id);
  }
  placeLabels(placed, width, bottom, rows, lane && priced.length ? [lane.right + 7] : []);
  // In the middle of its scale, but never past the end of the drawing, where the scale is short beside a lane.
  const title = Math.min((start + right) / 2, width - text.title.length * LETTER / 2);
  return { left: LEFT, right, top: TOP, bottom, start, title, lane, rows, columns, points: placed, y };
}
