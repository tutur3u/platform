import { MOTION, mayMove } from './motion';

export interface Place { x: number; y: number }
/** Further than this a row did not move, it is somewhere else: it fades in there. */
const NEAR = 480;
/** When most of what is in view is new, a list that starts from nothing would blink. */
const MOST = 0.5;
/** A width that has not changed for this long has settled. */
const RESTS = 150;

/**
 * How each row takes its place: from where it was, by fading in, or not at all. A list that got shorter can scroll its
 * page at the same moment, by `scrolled`: a row then comes from where it was seen.
 */
export function waysOf<Key>(before: ReadonlyMap<Key, Place>, now: ReadonlyMap<Key, Place>, seen: (key: Key) => boolean, scrolled = 0) {
  const ways = new Map<Key, Place | 'new'>();
  for (const [key, to] of now) {
    const from = before.get(key);
    const by = from && { x: from.x - to.x, y: from.y - to.y };
    if (by && Math.abs(by.x) < 1 && Math.abs(by.y) < 1) continue;
    if (!seen(key)) continue;
    if (by) by.y += scrolled;
    ways.set(key, by && Math.hypot(by.x, by.y) <= NEAR ? by : 'new');
  }
  return ways;
}

/**
 * Shows the way to a place that is already taken: the list itself changed at once, so a press always meets what is under
 * the pointer. Several of these add up, so a second change on the way goes on from there.
 */
export function takePlaces(ways: Iterable<[HTMLElement, Place | 'new']>, inView: number) {
  const all = [...ways];
  const from = all.filter(([, way]) => way === 'new').length > inView * MOST ? 0.4 : 0;
  for (const [row, way] of all) {
    if (way === 'new') row.animate([{ offset: 0, opacity: from }], { duration: MOTION.base, easing: MOTION.in });
    else row.animate({ translate: [`${way.x}px ${way.y}px`, '0px 0px'] }, { duration: MOTION.slow, easing: MOTION.move, composite: 'add' });
  }
}

/** A ref for a number or a few words that change while somebody looks: the new ones fade in where the old ones stood. */
export const softens = (words: HTMLElement | null) => {
  if (!words || typeof MutationObserver === 'undefined') return undefined;
  const changed = new MutationObserver(() => { if (mayMove()) words.animate([{ offset: 0, opacity: 0.2 }], { duration: MOTION.base, easing: MOTION.in }); });
  changed.observe(words, { characterData: true, childList: true, subtree: true });
  return () => changed.disconnect();
};

/** Where the rows stand in their list. Neither scrolling nor a movement changes that. */
function placesIn(list: HTMLElement) {
  const places = new Map<Element, Place>();
  for (const row of list.children) {
    if (!(row instanceof HTMLElement)) continue;
    const own = row.offsetParent === list;
    places.set(row, { x: row.offsetLeft - (own ? 0 : list.offsetLeft), y: row.offsetTop - (own ? 0 : list.offsetTop) });
  }
  return places;
}

/** How far down the page something stands. Neither scrolling nor a movement changes that. */
export function depthOf(part: HTMLElement) {
  let depth = 0;
  for (let at: Element | null = part; at instanceof HTMLElement; at = at.offsetParent) depth += at.offsetTop;
  return depth;
}

/** A list and what it stands in, up to its page or its dialog. */
function around(list: HTMLElement) {
  const boxes: Element[] = [];
  for (let at: Element | null = list; at && !at.matches('main, [role="dialog"], [role="alertdialog"]'); at = at.parentElement) boxes.push(at);
  return boxes;
}

/** Where each part below a list stood when somebody last saw it. All lists share this, so what two of them move moves once. */
const depths = new WeakMap<HTMLElement, number>();

function partsAfter(list: HTMLElement) {
  const parts: HTMLElement[] = [];
  for (const at of around(list)) {
    for (let next = at.nextElementSibling; next; next = next.nextElementSibling) if (next instanceof HTMLElement) parts.push(next);
  }
  return parts;
}

/**
 * How far each part was from its new place. `held` is how far the list itself moved while its page is scrolled: the browser
 * then keeps what is in view where it is.
 */
export function pushed<Part>(before: ReadonlyMap<Part, number>, now: ReadonlyMap<Part, number>, held = 0) {
  const ways = new Map<Part, number>();
  for (const [part, depth] of now) {
    const from = before.get(part);
    if (from === undefined || Math.abs(depth - from) < 1) continue;
    const by = from - depth + held;
    if (Math.abs(by) >= 1 && Math.abs(by) <= NEAR) ways.set(part, by);
  }
  return ways;
}

/**
 * A ref for a list whose rows come, go or change their order. New rows fade in, the others slide to their new place, and
 * only those in view. What stands below goes along. The rows need keys, so that each keeps its element. For a table that
 * draws only a part of its rows there is `VirtualTable`, which does this by itself.
 */
export const settles = (list: HTMLElement | null) => {
  if (!list || typeof MutationObserver === 'undefined' || typeof ResizeObserver === 'undefined') return undefined;
  let places = placesIn(list);
  let width = list.clientWidth;
  for (const part of [list, ...partsAfter(list)]) if (!depths.has(part)) depths.set(part, depthOf(part));
  let page: Element | undefined;
  let scrolled = 0;
  const scrolls = ({ target }: Event) => {
    if (!(target instanceof Element) || !target.contains(list)) return;
    page = target;
    scrolled = target.scrollTop;
  };
  document.addEventListener('scroll', scrolls, { capture: true, passive: true });
  const look = () => {
    const before = places;
    const wide = width;
    const parts = [list, ...partsAfter(list)];
    const stood = new Map(parts.flatMap((part) => depths.has(part) ? [[part, depths.get(part)!] as const] : []));
    const stands = new Map(parts.map((part) => [part, depthOf(part)]));
    for (const [part, depth] of stands) depths.set(part, depth);
    places = placesIn(list);
    width = list.clientWidth;
    return { before, resized: wide !== width, stood, stands };
  };
  const changed = new MutationObserver(() => {
    const { before, resized, stood, stands } = look();
    const from = scrolled;
    scrolled = page?.scrollTop ?? 0;
    if (resized || !before.size || !width || !mayMove()) return;
    const inView = (part: Element) => {
      const { top, bottom } = part.getBoundingClientRect();
      return bottom > 0 && top < window.innerHeight;
    };
    const rows = new Set([...places.keys()].filter(inView));
    takePlaces(waysOf(before, places, (row) => rows.has(row), scrolled - from) as Map<HTMLElement, Place | 'new'>, rows.size);
    const ways = pushed(stood, stands, scrolled > 0 ? stands.get(list)! - (stood.get(list) ?? stands.get(list)!) : 0);
    ways.delete(list);
    const parts = [...ways].filter(([part]) => inView(part));
    // The big table measures where it stands, which a movement would falsify.
    if (parts.some(([part]) => part.matches('[aria-rowcount]') || part.querySelector('[aria-rowcount]'))) return;
    takePlaces(parts.map(([part, y]) => [part, { x: 0, y: y + scrolled - from }]), parts.length);
  });
  changed.observe(list, { childList: true });
  // A row that opens, something above that grows, or another width moves the rest without a movement of its own.
  // While the width changes on every frame, reading all the places can wait until it rests.
  let rests: ReturnType<typeof setTimeout> | undefined;
  const sized = new ResizeObserver(() => {
    clearTimeout(rests);
    if (list.clientWidth === width) look();
    else rests = setTimeout(look, RESTS);
  });
  for (const box of around(list)) for (let at: Element | null = box; at; at = at.previousElementSibling) sized.observe(at);
  return () => {
    document.removeEventListener('scroll', scrolls, { capture: true });
    clearTimeout(rests);
    changed.disconnect();
    sized.disconnect();
  };
};

/** How far most of what was in view went. A tie is for staying. */
export function commonWay(before: Iterable<number>) {
  const counts = new Map<number, number>([[0, 0]]);
  for (const way of before) counts.set(Math.round(way), (counts.get(Math.round(way)) ?? 0) + 1);
  return [...counts].reduce((most, next) => next[1] > most[1] ? next : most)[0];
}

/** Which of these stands closest to where something was. */
export function nearest(names: readonly string[], places: ReadonlyMap<string, Place>, y: number) {
  return names.reduce<string | undefined>((best, name) => best === undefined || Math.abs(places.get(name)!.y - y) < Math.abs(places.get(best)!.y - y) ? name : best, undefined);
}

/** Which of these go past others. Of two that change their order it is the one that passes more, or the one that goes up. */
export function passing(before: ReadonlyMap<string, Place>, now: ReadonlyMap<string, Place>, names: Iterable<string>) {
  const known = [...names].filter((name) => before.has(name) && now.has(name));
  const met = new Map(known.map((name) => [name, known.filter((other) =>
    (before.get(other)!.y - before.get(name)!.y) * (now.get(other)!.y - now.get(name)!.y) < 0)]));
  return known.filter((name) => {
    const passed = met.get(name)!;
    return passed.length > 0 && passed.every((other) => {
      const more = passed.length - met.get(other)!.length;
      return more > 0 || (more === 0 && now.get(name)!.y < now.get(other)!.y);
    });
  });
}

/** The colour something lies on, when that is one plain colour. */
function groundOf(part: HTMLElement) {
  for (let at = part.parentElement; at; at = at.parentElement) {
    const { backgroundColor, backgroundImage } = getComputedStyle(at);
    if (backgroundImage !== 'none') return undefined;
    if (backgroundColor !== 'rgba(0, 0, 0, 0)') return /rgba|\//.test(backgroundColor) ? undefined : backgroundColor;
  }
  return undefined;
}

/** A row on its way past others covers them, so no two names are ever written over each other. */
function goesOver(row: HTMLElement) {
  const ground = groundOf(row);
  row.animate(ground ? { backgroundColor: [ground, ground], zIndex: [1, 1] } : { opacity: [1, 0.1, 0.1, 1] }, { duration: MOTION.slow });
}

/** What stands in a list with groups, by its name. */
function named(list: HTMLElement) {
  const top = depthOf(list);
  const parts = new Map<string, HTMLElement>();
  const places = new Map<string, Place>();
  for (const part of list.querySelectorAll<HTMLElement>('[data-place]')) {
    parts.set(part.dataset.place!, part);
    places.set(part.dataset.place!, { x: 0, y: depthOf(part) - top });
  }
  return { parts, places };
}

/**
 * A ref for a list with groups that scrolls by itself. Its rows and headings have a `data-place`, a name that stays with
 * them, because a row that goes into another group is a new element there. Everything slides to its new place, and while
 * the list is scrolled, most of what is in view stays where it is. The keyboard goes along with its row, and to the next
 * one when its row is gone. The list needs `overflow-anchor: none`, or the browser would hold the place a second time.
 */
export const settlesGroups = (list: HTMLElement | null) => {
  if (!list || typeof MutationObserver === 'undefined' || typeof ResizeObserver === 'undefined') return undefined;
  let { places } = named(list);
  let scrolled = list.scrollTop;
  const scrolls = () => { scrolled = list.scrollTop; };
  list.addEventListener('scroll', scrolls, { passive: true });
  let held: { name: string; part: HTMLElement } | undefined;
  const takes = ({ target }: FocusEvent) => {
    const part = target instanceof Element && target.matches('a, button') ? target.closest<HTMLElement>('[data-place]') : null;
    held = part ? { name: part.dataset.place!, part } : undefined;
  };
  // A row that is taken away can say so while it still stands there.
  const leaves = () => setTimeout(() => { if (held?.part.isConnected && !held.part.contains(document.activeElement)) held = undefined; });
  list.addEventListener('focusin', takes);
  list.addEventListener('focusout', leaves);
  const keepKeyboard = (parts: ReadonlyMap<string, HTMLElement>, before: ReadonlyMap<string, Place>) => {
    if (!held || held.part.isConnected) return;
    const { name, part } = held;
    held = undefined;
    // Somebody is writing somewhere else by now.
    if (!document.activeElement?.contains(list)) return;
    const stood = before.get(name)?.y ?? 0;
    const rows = [...parts].filter(([, other]) => other.matches('li')).map(([key]) => key);
    const row = parts.get(name) ?? (part.matches('li') ? parts.get(nearest(rows, places, stood) ?? '') : undefined);
    (row?.matches('a, button') ? row : row?.querySelector<HTMLElement>('a, button'))?.focus({ preventScroll: true });
  };
  const changed = new MutationObserver((changes) => {
    // What changes within a row moves no other.
    if (changes.every(({ target }) => target instanceof Element && target.closest('[data-place]'))) return;
    const before = places;
    const now = named(list);
    places = now.places;
    const height = list.clientHeight;
    const from = scrolled;
    const seen = [...before].filter(([name, { y }]) => places.has(name) && y >= from && y < from + height);
    const way = from > 0 ? commonWay(seen.map(([name, { y }]) => places.get(name)!.y - y)) : 0;
    const most = list.scrollHeight - height;
    if (way || from > most) {
      scrolled = Math.max(0, Math.min(most, from + way));
      list.scrollTop = scrolled;
    }
    keepKeyboard(now.parts, before);
    if (!before.size || !height || !mayMove()) return;
    const by = scrolled - from;
    const inView = new Set([...places].filter(([, { y }]) => y > scrolled - 40 && y < scrolled + height).map(([name]) => name));
    const stood = new Map([...before].map(([name, { x, y }]) => [name, { x, y: y + by }]));
    const ways = waysOf(stood, places, (name) => inView.has(name));
    takePlaces([...ways].map(([name, to]) => [now.parts.get(name)!, to]), inView.size);
    for (const name of passing(stood, places, inView)) if (typeof ways.get(name) === 'object') goesOver(now.parts.get(name)!);
  });
  changed.observe(list, { childList: true, subtree: true });
  // With larger letters every row has another place, and none of them moved.
  const sized = new ResizeObserver(() => { ({ places } = named(list)); });
  sized.observe(list);
  return () => {
    list.removeEventListener('scroll', scrolls);
    list.removeEventListener('focusin', takes);
    list.removeEventListener('focusout', leaves);
    changed.disconnect();
    sized.disconnect();
  };
};
