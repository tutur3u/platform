import { MOTION, mayMove } from './motion';

/** The outlines of a chart and its points, by what holds one row of them. Recharts keeps the points of a line outside of it. */
const ROWS = [
  [':is(.recharts-line, .recharts-area)', '.recharts-curve'],
  ['.recharts-pie', '.recharts-sector'],
  [':is(.recharts-line-dots, .recharts-area-dots)', ':is(.recharts-dot, .recharts-symbols)'],
] as const;
/** When most of a chart is new, one that starts from nothing would blink. */
const MOST = 0.5;

interface Shape { element: SVGElement; svg: Element | null; /** The outline of a form, or null for a mark, which only has a place. */ d: string | null; x: number; y: number }

const NUMBER = /-?[\d.]+(?:e[-+]?\d+)?/g;
const stepsOf = (d: string) => d.replace(NUMBER, '#').replace(/[\s,]+/g, ' ');
/** Whether one outline can bend into the other: both take the same steps, only to other places. */
export const alike = (one: string, other: string) => stepsOf(one) === stepsOf(other);
/** The outline on the way from one to the other. */
export function between(one: string, other: string, share: number) {
  const from = one.match(NUMBER) ?? [];
  let at = 0;
  return other.replace(NUMBER, (to) => {
    const start = Number(from[at++]);
    return String(start + (Number(to) - start) * share);
  });
}

/** Recharts breaks the line inside the outline of a round bar, and `path()` does not take that: the bar would jump. */
export const outline = (d: string | null) => (d ?? '').replace(/\s+/g, ' ');

function placeOf(mark: Element) {
  const [x = 0, y = 0] = mark.hasAttribute('cx') ? [Number(mark.getAttribute('cx')), Number(mark.getAttribute('cy'))]
    : (mark.getAttribute('data-at') ?? mark.getAttribute('transform') ?? '').match(NUMBER)?.map(Number) ?? [];
  return { x, y };
}

/** The names of the bars of each row, in their order. */
type Names = Map<number, string[]>;

/** As many bars as before are the same bars. Otherwise some have no height now or had none, and a bar is known by its place. */
function barNames(bars: SVGElement[], row: number, names: Names) {
  const known = names.get(row);
  if (known?.length === bars.length) return known;
  const wide = new Set(bars.map((bar) => bar.getAttribute('width')));
  const own = bars.map((bar) => `${row} bar ${bar.getAttribute(wide.size === 1 ? 'x' : 'y')}`);
  names.set(row, own);
  return own;
}

/** Every shape under the name it keeps: recharts makes its elements anew for other numbers. A mark with `data-at` keeps its own. */
function shapesIn(chart: HTMLElement, names: Names) {
  const shapes = new Map<unknown, Shape>();
  const add = (name: unknown, element: SVGElement, isMark: boolean) => shapes.set(name, { element, svg: element.ownerSVGElement, ...(isMark ? { d: null, ...placeOf(element) } : { d: outline(element.getAttribute('d')), x: 0, y: 0 }) });
  const each = (within: ParentNode, what: string) => [...within.querySelectorAll<SVGElement>(what)];
  for (const mark of each(chart, '[data-at]')) add(mark, mark, true);
  each(chart, '.recharts-bar').forEach((holder, row) => {
    const bars = each(holder, '.recharts-rectangle');
    barNames(bars, row, names).forEach((name, index) => add(name, bars[index]!, false));
  });
  ROWS.forEach(([holders, parts], kind) => each(chart, holders).forEach((holder, row) =>
    each(holder, parts).forEach((part, index) => add(`${kind} ${row} ${index}`, part, parts.includes('dot')))));
  return shapes;
}

function textsIn(chart: HTMLElement, changes: MutationRecord[]) {
  const texts = new Set<Element>();
  for (const { type, target, addedNodes } of changes) {
    if (type === 'attributes') continue;
    const own = (target instanceof Element ? target : target.parentElement)?.closest('svg text');
    if (own) texts.add(own);
    for (const node of addedNodes) if (node instanceof SVGElement) for (const text of node.matches('text') ? [node] : node.querySelectorAll('text')) texts.add(text);
  }
  return [...texts].filter((text) => chart.contains(text));
}

/**
 * A ref for what holds a chart. The chart itself changes at once, and this shows the way there: bars and lines bend from
 * what they were, marks slide, new parts and other words on the axes fade in. A chart that only gets another width follows
 * it without a movement, and so does whatever the pointer brings up.
 */
export const redraws = (chart: HTMLElement | null) => {
  if (!chart || typeof MutationObserver === 'undefined') return undefined;
  const moving = new Map<unknown, { going: Animation; from: Shape; to: Shape }>();
  const names: Names = new Map();
  let shapes = shapesIn(chart, names);
  let width = chart.clientWidth;
  // A chart measures itself after it is first drawn, and after it got another width.
  let calm = performance.now() + MOTION.base;
  /** Ends the movement of a shape, and says where it was seen last. */
  const stop = (name: unknown) => {
    const now = moving.get(name);
    if (!now) return undefined;
    const share = now.going.effect?.getComputedTiming().progress ?? 1;
    now.going.cancel();
    moving.delete(name);
    const { from, to } = now;
    return { ...to, d: to.d && from.d && between(from.d, to.d, share), x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share };
  };
  const stopAll = () => { for (const name of [...moving.keys()]) stop(name); };
  const move = (name: unknown, from: Shape, to: Shape) => {
    const frames = to.d === null ? { translate: [`${from.x - to.x}px ${from.y - to.y}px`, '0px 0px'] } : { d: [`path("${from.d}")`, `path("${to.d}")`] };
    const going = to.element.animate(frames as PropertyIndexedKeyframes, { duration: MOTION.slow, easing: MOTION.move });
    moving.set(name, { going, from, to });
    going.onfinish = () => { if (moving.get(name)?.going === going) moving.delete(name); };
  };
  const fade = (part: Element, opacity: number) => part.animate([{ offset: 0, opacity }], { duration: MOTION.base, easing: MOTION.in });

  const changed = new MutationObserver((changes) => {
    const [before, wide, now] = [shapes, width, performance.now()];
    shapes = shapesIn(chart, names);
    width = chart.clientWidth;
    const first = !before.size;
    if (first || wide !== width) calm = now + MOTION.base;
    const { top, bottom } = chart.getBoundingClientRect();
    const seen = shapes.size > 0 && mayMove() && bottom > 0 && top < window.innerHeight;
    if (!seen || now < calm) {
      stopAll();
      if (seen && first) for (const drawing of new Set([...shapes.values()].map(({ svg }) => svg))) if (drawing) fade(drawing, 0);
      return;
    }
    /** Whether a shape is still the one it was, in the same chart. A part of a whole is not: its arc would lose its form on the way. */
    const same = (from: Shape | undefined, to: Shape) => from !== undefined && from.svg === to.svg && (to.d === null || (alike(from.d ?? '', to.d) && !to.element.matches('.recharts-sector')));
    // The points of a line that became another line do not belong to the old ones.
    const other = [...shapes].some(([name, to]) => to.element.matches('.recharts-curve') && !same(before.get(name), to));
    const fresh: SVGElement[] = [];
    for (const [name, to] of shapes) {
      const from = before.get(name);
      const still = from && from.d === to.d && from.x === to.x && from.y === to.y;
      if (still && from.element === to.element) continue;
      // On the way already: it goes on from where it is seen.
      const last = stop(name) ?? from;
      if (!last || !same(from, to) || (other && to.d === null)) {
        if (!still) fresh.push(to.element);
      } else if (last.d !== to.d || last.x !== to.x || last.y !== to.y) move(name, last, to);
    }
    for (const name of [...moving.keys()]) if (!shapes.has(name)) stop(name);
    for (const element of fresh) fade(element, fresh.length > shapes.size * MOST ? 0.4 : 0);
    for (const text of textsIn(chart, changes)) fade(text, 0.2);
  });
  changed.observe(chart, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['d', 'cx', 'cy', 'transform', 'data-at'] });
  return () => {
    changed.disconnect();
    stopAll();
  };
};
