import { MOTION, mayMove } from './motion';

const CHOSEN = '[aria-current]:not([aria-current="false"]), [aria-pressed="true"], [data-state="active"]';
/** What makes a choice look chosen. The words change their colour by themselves. */
const LOOK = ['backgroundColor', 'boxShadow', 'borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomLeftRadius', 'borderBottomRightRadius',
  ...(['Top', 'Right', 'Bottom', 'Left'] as const).flatMap((side) => [`border${side}Width`, `border${side}Style`, `border${side}Color`] as const)] as const;
const CHANGES = /^(?:background|border|box-shadow)/;
/** A row that comes back within this time is the same row on another page. */
const SAME_ROW = 400;

interface Box { x: number; y: number; width: number; height: number }
const left = new Map<string, { box: Box; at: number }>();

/** The line under a tab can belong to a box around it. */
const marked = (choice: Element) => choice.closest<HTMLElement>('[data-mark]') ?? choice as HTMLElement;
function boxIn(row: HTMLElement, choice: Element): Box {
  const [outer, inner] = [row.getBoundingClientRect(), marked(choice).getBoundingClientRect()];
  return { x: inner.left - outer.left - row.clientLeft + row.scrollLeft, y: inner.top - outer.top - row.clientTop + row.scrollTop, width: inner.width, height: inner.height };
}

/**
 * A ref for a row of choices, one of them chosen: tabs, a menu, a switch. When another one is chosen, the mark slides
 * there from the last one, or from where it is on its way. The choices look as they always do; on the way the mark is
 * drawn by the row itself, behind their words. With a `name` the mark also slides when the row is drawn anew on the next page.
 */
const slidingMark = (name?: string) => (row: HTMLElement | null) => {
  if (!row || typeof MutationObserver === 'undefined') return undefined;
  row.setAttribute('data-slides', '');
  let chosen = row.querySelector(CHOSEN);
  let running: Animation[] = [];

  const settle = (choice: HTMLElement) => {
    for (const each of choice.getAnimations()) if ('transitionProperty' in each && CHANGES.test(String(each.transitionProperty))) each.finish();
  };
  const slide = (from: Box, choice: Element) => {
    const target = marked(choice);
    const to = boxIn(row, choice);
    if (!to.width || !from.width) return;
    const style = getComputedStyle(target);
    void style.backgroundColor;
    settle(target);
    const look = Object.fromEntries(LOOK.map((part) => [part, style[part]]));
    const at = ({ x, y, width, height }: Box) => ({ ...look, opacity: 1, transform: `translate(${x}px, ${y}px)`, width: `${width}px`, height: `${height}px` });
    for (const each of running) each.cancel();
    const timing = { duration: MOTION.base, easing: MOTION.move };
    const bare = { backgroundColor: 'transparent', borderColor: 'transparent', boxShadow: 'none' };
    running = [row.animate([at(from), at(to)], { ...timing, pseudoElement: '::before' }), target.animate([bare, bare], timing)];
  };
  const underway = (): Box | undefined => {
    if (running[0]?.playState !== 'running') return undefined;
    const now = getComputedStyle(row, '::before');
    const { e: x, f: y } = new DOMMatrixReadOnly(now.transform);
    return { x, y, width: parseFloat(now.width), height: parseFloat(now.height) };
  };

  const before = name ? left.get(name) : undefined;
  if (before && chosen && performance.now() - before.at < SAME_ROW && mayMove()) slide(before.box, chosen);

  const watch = new MutationObserver(() => {
    const now = row.querySelector(CHOSEN);
    if (!now || now === chosen) return;
    const last = chosen;
    chosen = now;
    if (!last?.isConnected || !mayMove() || !row.checkVisibility({ visibilityProperty: true })) return;
    const from = underway() ?? boxIn(row, last);
    settle(marked(last));
    slide(from, now);
  });
  watch.observe(row, { subtree: true, attributes: true, attributeFilter: ['aria-current', 'aria-pressed', 'data-state'] });
  return () => {
    watch.disconnect();
    if (name && chosen?.isConnected) left.set(name, { box: underway() ?? boxIn(row, chosen), at: performance.now() });
    for (const each of running) each.cancel();
  };
};

export const slides = slidingMark();
export const slidesInExplorer = slidingMark('explorer');
