import { mayMove } from './motion';

/** What opens in the middle of the window and can grow out of what was pressed. A side pane slides in from its edge instead, and a question that asks for a yes does not move at all. */
const GROWS = '[data-slot="dialog-content"][data-presentation="default"]:not([data-asks]), [data-record-frame]:not([data-record-frame="pane"])';
/** Everything that opens over the page, whether it moves or not, menus too, and what darkens the page behind it: a press there closes it. */
const OPENS = '[data-slot="dialog-content"], [data-slot="alert-dialog-content"], [data-record-frame], [data-slot="dialog-overlay"], [data-slot="alert-dialog-overlay"], [data-record-veil], [data-radix-popper-content-wrapper]';
const ROW = 'tr, [role="row"]';
const THING = 'a, button, [role="button"], [role="option"], img';
/** Something that opens later than this has nothing to do with the last press. */
const RECENT = 1500;
/** A second press this soon after the first, on the same place, is the other half of a double click. */
const DOUBLE = 500;
/** Where the computer itself says that it was a double click, as slow as somebody has set it. */
const SLOW_DOUBLE = 2000;
const SAME_PLACE = 6;
/** How large it is where it comes from. */
const SMALL = 0.5;

interface Press { x: number; y: number; at: number }
/**
 * Whether a press is the second half of a double click that was meant for something else: what it meets only `opened`
 * because of the first half, or what the first half met has `gone` from over it.
 */
export const isStray = (first: Press | undefined, now: Press, opened: number | undefined, gone = false, within = DOUBLE) => first !== undefined
  && (gone || (opened !== undefined && opened > first.at)) && now.at - first.at < within && Math.hypot(now.x - first.x, now.y - first.y) < SAME_PLACE;

interface Source { element?: Element; x: number; y: number }
let pressed: (Source & { at: number }) | undefined;
const sources = new WeakMap<Element, Source>();
/** It still fades, but a press goes through it already. Around a menu it is what stands in the wrapper that says so. In a dialog that can be a choice that is closed. */
export const isGone = (over: Element) => !over.isConnected || over.matches('[data-state="closed"]')
  || (over.matches('[data-radix-popper-content-wrapper]') && [...over.children].some((child) => child.matches('[data-state="closed"]')));
/** When each of them came in. */
const since = new WeakMap<Element, number>();

const middle = ({ left, top, width, height }: DOMRect) => ({ x: left + width / 2, y: top + height / 2 });
/** Where something came from stands now, unless it is gone or out of sight. */
function placeNow({ element, x, y }: Source) {
  if (!element) return { x, y };
  const box = element.getBoundingClientRect();
  const seen = element.isConnected && box.width > 0 && box.bottom > 0 && box.right > 0 && box.top < window.innerHeight && box.left < window.innerWidth;
  return seen ? middle(box) : undefined;
}

/** From the middle of `box` to where it came from, as the variables that `grow-in` and `grow-out` in motion.css read. */
function way(box: DOMRect, source: Source | undefined): [string, string][] {
  const from = source && placeNow(source);
  if (!from) return [['--grow-x', '0px'], ['--grow-y', '0px'], ['--grow-size', '0.97']];
  const { x, y } = middle(box);
  return [['--grow-x', `${Math.round(from.x - x)}px`], ['--grow-y', `${Math.round(from.y - y)}px`], ['--grow-size', String(SMALL)]];
}
const tell = (element: HTMLElement, variables: [string, string][]) => { for (const [name, value] of variables) element.style.setProperty(name, value); };

function opened(content: HTMLElement) {
  const source = pressed && performance.now() - pressed.at < RECENT ? pressed : undefined;
  if (!mayMove()) return;
  // The page can still hold the way of the last one that closed.
  if (!source) return tell(content, way(content.getBoundingClientRect(), undefined));
  sources.set(content, source);
  // Measured where it will stand, not at the start of its movement.
  content.style.setProperty('animation', 'none');
  const box = content.getBoundingClientRect();
  content.style.removeProperty('animation');
  tell(content, way(box, source));
  // It goes back to where the row is by then.
  new MutationObserver(() => { if (content.dataset.state === 'closed') tell(content, way(content.getBoundingClientRect(), source)); }).observe(content, { attributeFilter: ['data-state'] });
}

/** For something whose picture goes back alone: tells the picture the way. */
export function growsBack(content: HTMLElement) {
  const box = content.getBoundingClientRect();
  tell(document.documentElement, content.dataset.recordFrame === 'pane'
    ? [['--grow-x', `${Math.round(box.width)}px`], ['--grow-y', '0px'], ['--grow-size', '1']] : way(box, sources.get(content)));
}

/** Remembers what was pressed last, and lets what opens because of it grow out of it. */
export function startGrowing(page: Document = document) {
  const press = (event: Event, x: number, y: number) => {
    const target = event.target instanceof Element ? event.target : undefined;
    const element = target?.closest(ROW) ?? target?.closest(THING) ?? undefined;
    pressed = { element, x, y, at: performance.now() };
  };
  // What opens because of the first press can lie under the second one of a double click, which was not meant for it.
  // The same when the first one closed something: then the second one meets the page that was below.
  let first: (Press & { over: Element | null }) | undefined;
  let before: typeof first;
  let stray = false;
  const strays = (now: Press, over: Element | null, within?: number) =>
    isStray(before, now, over ? since.get(over) : undefined, Boolean(before?.over && isGone(before.over)), within);
  const pointer = (event: PointerEvent) => {
    stray = false;
    if (event.button !== 0) return;
    const now = { x: event.clientX, y: event.clientY, at: performance.now() };
    const over = event.target instanceof Element ? event.target.closest(OPENS) : null;
    before = first;
    stray = strays(now, over);
    if (stray) return hold(event);
    first = { ...now, over };
    press(event, event.clientX, event.clientY);
  };
  const hold = (event: Event) => {
    if (!stray) return;
    event.preventDefault();
    event.stopPropagation();
  };
  // A slow one is known here at the earliest, before anything is clicked.
  const down = (event: MouseEvent) => {
    if (event.detail > 1 && event.button === 0) stray ||= strays({ x: event.clientX, y: event.clientY, at: performance.now() }, event.target instanceof Element ? event.target.closest(OPENS) : null, SLOW_DOUBLE);
    hold(event);
  };
  // A key or a screen reader clicks without a press, and that is always meant.
  const click = (event: MouseEvent) => { if (event.detail > 0) hold(event); };
  const key = (event: KeyboardEvent) => {
    pressed = undefined;
    if ((event.key === 'Enter' || event.key === ' ') && event.target instanceof Element && event.target.closest(`${ROW}, ${THING}`)) press(event, 0, 0);
  };
  page.addEventListener('pointerdown', pointer, true);
  page.addEventListener('mousedown', down, true);
  for (const kind of ['pointerup', 'mouseup', 'dblclick'] as const) page.addEventListener(kind, hold, true);
  page.addEventListener('click', click, true);
  page.addEventListener('keydown', key, true);
  const watch = new MutationObserver((changes) => {
    for (const { addedNodes } of changes) for (const node of addedNodes) {
      if (!(node instanceof HTMLElement) || !node.matches(OPENS)) continue;
      since.set(node, performance.now());
      if (node.matches(GROWS)) opened(node);
    }
  });
  watch.observe(page.body, { childList: true });
  return () => {
    page.removeEventListener('mousedown', down, true);
    for (const kind of ['pointerup', 'mouseup', 'dblclick'] as const) page.removeEventListener(kind, hold, true);
    page.removeEventListener('click', click, true);
    page.removeEventListener('pointerdown', pointer, true);
    page.removeEventListener('keydown', key, true);
    watch.disconnect();
  };
}
