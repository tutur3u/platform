import type { PlacedGroup } from './graph-layout';

/** Letters of a name, its lines and the space around it, in pixels of the view. */
const NAME = { letter: 6.9, line: 15, gap: 6, edge: 12, least: 56 };
/** The most room one name may ask for. The next one is taken when it lets the picture be this much larger. */
const SIZES = [{ width: 156, lines: 2 }, { width: 116, lines: 2 }, { width: 116, lines: 1 }, { width: 80, lines: 1 }];
const WORTH = 1.25;
/** Empty ground between two groups, in pixels. */
const APART = 5;
/** What the view keeps free around the graph on both sides together, in pixels. */
const MARGINS = 40;
/** Rounds the groups get to make room for each other at one scale. */
const ROUNDS = 150;

/** How much room a title wants: one line when it is short, else two. The real width is measured when it is drawn. */
function nameSpace(title: string, most: (typeof SIZES)[number]) {
  const long = title.trim().length * NAME.letter;
  const lines = long + NAME.edge <= most.width * 0.7 ? 1 : most.lines;
  const width = Math.max(NAME.least, Math.min(most.width, (lines === 1 ? long : long / 2 + NAME.letter * 4) + NAME.edge));
  return { half: width / 2, high: lines * NAME.line + NAME.gap };
}

interface Item { group: PlacedGroup; x: number; y: number; r: number; half: number; high: number; mass: number }

/** Whether two points are closer than `reach`. A little too often is fine: the exact length decides after this. */
const within = (x: number, y: number, reach: number) => x * x + y * y < reach * reach * (1 + 1e-9);

/** Moves two groups apart when a circle or a name of one lies on the other. Says how far they were into each other. */
function part(a: Item, b: Item, apart: number) {
  // This runs for millions of pairs and most do not touch, so lengths are only worked out for those that might.
  let bestX = 0;
  let bestY = 0;
  let most = 0;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const touch = a.r + b.r + apart;
  if (within(dx, dy, touch)) {
    const length = Math.hypot(dx, dy) || 1;
    const depth = touch - length;
    if (depth > 0) { bestX = (dx / length || 1) * depth; bestY = dy / length * depth; most = depth; }
  }
  // Two names.
  const across = a.half + b.half + apart - Math.abs(dx);
  if (across > 0) {
    const topA = a.y - a.r;
    const topB = b.y - b.r;
    const down = Math.min(topA - (topB - b.high), topB - (topA - a.high)) + apart;
    if (down > 0 && Math.min(across, down) > most) {
      if (across < down) { bestX = (dx < 0 ? -1 : 1) * across; bestY = 0; most = across; }
      else { bestX = 0; bestY = (topB < topA ? -1 : 1) * down; most = down; }
    }
  }
  // A name and the other's circle: `side` is the way from the name's owner to the circle's.
  for (let side = 1; side >= -1; side -= 2) {
    const name = side === 1 ? a : b;
    const circle = side === 1 ? b : a;
    const bottom = name.y - name.r;
    const ox = circle.x - Math.max(name.x - name.half, Math.min(name.x + name.half, circle.x));
    const oy = circle.y - Math.max(bottom - name.high, Math.min(bottom, circle.y));
    const reach = circle.r + apart;
    if (!within(ox, oy, reach)) continue;
    const gap = Math.hypot(ox, oy);
    const depth = reach - gap;
    if (depth <= most) continue;
    bestX = gap > 0 ? ox / gap * side * depth : 0;
    bestY = (gap > 0 ? oy / gap * side : (circle.y < bottom - name.high / 2 ? -1 : 1) * side) * depth;
    most = depth;
  }
  if (!most) return 0;
  // The smaller one gives way.
  const share = b.mass / (a.mass + b.mass);
  a.x -= bestX * share;
  a.y -= bestY * share;
  b.x += bestX * (1 - share);
  b.y += bestY * (1 - share);
  return most;
}

/** Puts groups back in order from left to right. They hardly move in one round, so few change places. */
function resort(order: Item[]) {
  for (let i = 1; i < order.length; i++) {
    const item = order[i]!;
    let at = i;
    for (; at > 0 && order[at - 1]!.x > item.x; at--) order[at] = order[at - 1]!;
    order[at] = item;
  }
}

/** Lets the groups make room for each other inside a box around the middle. False when there is not enough of it. */
function settle(items: Item[], width: number, height: number, pixel: number) {
  const apart = APART * pixel;
  const reach = Math.max(...items.map((item) => Math.max(item.r, item.half)));
  const order = [...items];
  order.sort((a, b) => a.x - b.x);
  for (let round = 0; round < ROUNDS; round++) {
    if (round) resort(order);
    let worst = 0;
    for (let i = 0; i < order.length; i++) {
      const a = order[i]!;
      const limit = Math.max(a.r, a.half) + reach + apart;
      const [top, bottom] = [a.y - a.r - a.high - apart, a.y + a.r + apart];
      for (let j = i + 1; j < order.length; j++) {
        const b = order[j]!;
        if (b.x - a.x >= limit) break;
        if (b.y + b.r > top && b.y - b.r - b.high < bottom) worst = Math.max(worst, part(a, b, apart));
      }
    }
    for (const item of items) {
      const side = Math.max(0, width / 2 - Math.max(item.r, item.half));
      item.x = Math.max(-side, Math.min(side, item.x));
      item.y = Math.max(-height / 2 + item.r + item.high, Math.min(height / 2 - item.r, item.y));
    }
    if (worst < pixel * 1.5) return true;
  }
  return false;
}

/**
 * Gives every group of a wide picture a strip above its circle for its name, near where the group was, so that
 * neither circles nor names touch. A name keeps its size on the screen, so this looks for the largest scale at which
 * everything has a place. Leaves the groups as they are when there is none worth it. `least` is the smallest scale
 * at which records can still be told apart.
 */
export function spaceNames(groups: PlacedGroup[], view: { width: number; height: number }, least: number) {
  const [wide, tall] = [Math.max(1, view.width - MARGINS), Math.max(1, view.height - MARGINS)];
  const spread = (axis: 'x' | 'y') => {
    const [low, high] = [Math.min(...groups.map((group) => group[axis] - group.r)), Math.max(...groups.map((group) => group[axis] + group.r))];
    return { middle: (low + high) / 2, length: Math.max(1, high - low) };
  };
  const [across, down] = [spread('x'), spread('y')];
  const base = Math.max(0.5, across.length / wide, down.length / tall);
  let best: { items: Item[]; pixel: number; cost: number } | undefined;
  for (const [index, size] of SIZES.entries()) {
    let found: { items: Item[]; pixel: number } | undefined;
    const attempt = (pixel: number) => {
      const [width, height] = [wide * pixel, tall * pixel];
      const items = groups.map((group, at): Item => {
        const before = found?.items[at];
        const { half, high } = nameSpace(group.anchor.title, size);
        return { group, r: group.r, half: half * pixel, high: high * pixel, mass: group.r ** 2,
          // What worked at a larger scale is the best start for the next one.
          x: before ? before.x * pixel / found!.pixel : (group.x - across.middle) / across.length * width,
          y: before ? before.y * pixel / found!.pixel : (group.y - down.middle) / down.length * height };
      });
      return settle(items, width, height, pixel) ? items : undefined;
    };
    // Shorter names are only worth a try when the whole ones cost a lot.
    if (best && best.pixel < base * WORTH) break;
    // Names grow with the picture, so a very large one can be harder to fill than one in between.
    for (const larger of [1.9, 1.6, 1.35]) {
      const items = attempt(base * larger);
      if (items) { found = { items, pixel: base * larger }; break; }
    }
    if (!found) continue;
    let [low, high] = [base * 0.85, found.pixel];
    for (let i = 0; i < 5; i++) {
      const pixel = Math.sqrt(low * high);
      const items = attempt(pixel);
      if (items) { found = { items, pixel }; high = pixel; } else low = pixel;
    }
    const cost = high * WORTH ** index;
    if (high <= 1 / least && (!best || cost < best.cost)) best = { items: found.items, pixel: high, cost };
  }
  for (const { group, x, y, half, high } of best?.items ?? []) Object.assign(group, { x, y, half, name: high });
}
