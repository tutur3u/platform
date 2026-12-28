import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react';
import { depthOf } from '../lib/list-motion';
import { MOTION } from '../lib/motion';
import { scrollBehavior } from './conversation-preferences';

const GLIDE = MOTION.slow;
const RISE = MOTION.slow;
const FLY = 340;
const EASE = MOTION.in;
/** Between the press that sent the words and their bubble. */
const SOON = 500;

/** The system, Lumen's own setting and the setting for conversations each keep everything still. */
export const moves = () => scrollBehavior() === 'smooth' && typeof Element.prototype.animate === 'function';

/**
 * What was just added at the end comes into view smoothly. The thread is at its new place at once and only looks as if
 * it were still on the way, so scrolling, wherever the reader takes it, never has to wait or to win against it.
 * Several of these add up while a reply grows.
 */
export function glide(view: HTMLElement, by: number) {
  if (Math.abs(by) < 1 || Math.abs(by) > view.clientHeight || !moves()) return;
  view.querySelector('.chat-log')?.animate({ translate: [`0 ${by}px`, '0 0'] }, { duration: GLIDE, easing: EASE, composite: 'add' });
}

/** The small window is as high as what is in it, and stands on its lower edge. It grows line by line without a jump. `free` where nobody chose its height. */
export function useSmoothHeight(section: RefObject<HTMLElement | null>, free: boolean, live: boolean) {
  const now = useRef(live);
  useEffect(() => { now.current = live; }, [live]);
  useLayoutEffect(() => {
    const element = section.current;
    if (!free || !element) return;
    let height = 0;
    let growing: Animation | undefined;
    const check = () => {
      if (growing) return;
      const before = height;
      height = element.offsetHeight;
      if (!before || before === height || !now.current || !moves()) return;
      element.setAttribute('data-growing', '');
      growing = element.animate({ height: [`${before}px`, `${height}px`] }, { duration: GLIDE, easing: EASE, fill: 'forwards' });
      growing.onfinish = () => {
        // Between two steps the window has its full height for a moment, where the browser takes the thread up a line.
        const view = element.querySelector('.chat-viewport');
        const top = view?.scrollTop ?? 0;
        growing?.cancel();
        growing = undefined;
        // More can have come in on the way.
        check();
        if (!growing) element.removeAttribute('data-growing');
        else if (view) view.scrollTop = top;
      };
    };
    // New words are seen before the next frame begins, so nothing is ever placed by a height that is not shown.
    const words = new MutationObserver(check);
    words.observe(element, { childList: true, characterData: true, subtree: true });
    const size = new ResizeObserver(check);
    size.observe(element);
    return () => {
      words.disconnect();
      size.disconnect();
      growing?.cancel();
      element.removeAttribute('data-growing');
    };
  }, [section, free]);
}

let lifted = -Infinity;
/** The words in the box are sent now: their bubble starts from there. */
export const lift = () => { lifted = performance.now(); };

interface Flight { id: string; copy: HTMLElement; bubble: HTMLElement; field: HTMLElement; began?: number; x: number; y: number }
let flight: Flight | undefined;
/** The message that came in last. It is drawn anew when its chat takes over from the box, and must not come in twice. */
let arrived: string | undefined;

const eased = (at: number) => 1 - (1 - at) ** 4;

function land() {
  if (!flight) return;
  flight.copy.remove();
  flight.bubble.style.opacity = '';
  flight = undefined;
}

/** Runs once the thread has followed its end in this frame. */
function next(copy: HTMLElement) {
  requestAnimationFrame((now) => {
    const settled = new ResizeObserver(() => { settled.disconnect(); step(now); });
    if (copy.isConnected) settled.observe(copy);
    else land();
  });
}

/** The bubble can still move while the thread glides or a line comes in below it, so each frame leads to where it is now. */
function step(now: number) {
  if (!flight) return;
  const { copy, bubble, field } = flight;
  flight.began ??= now;
  const at = Math.min(1, Math.max(0, now - flight.began) / FLY);
  if (at === 1 || !bubble.isConnected || !field.isConnected) return land();
  const to = bubble.getBoundingClientRect();
  const from = field.getBoundingClientRect();
  const left = 1 - eased(at);
  const style = getComputedStyle(field);
  const inner = getComputedStyle(bubble);
  // The first letters stand on the ones in the box.
  const x = to.left + (from.left + parseFloat(style.paddingLeft) - parseFloat(inner.paddingLeft) - to.left) * left;
  const y = to.top + (from.bottom - parseFloat(style.paddingBottom) + parseFloat(inner.paddingBottom) - to.bottom) * left;
  copy.style.width = `${to.width}px`;
  copy.style.transform = `translate(${x - flight.x}px, ${y - flight.y}px)`;
  next(copy);
}

function fly(id: string, bubble: HTMLElement): boolean {
  const surface = bubble.closest<HTMLElement>('.chat-surface');
  const field = surface?.querySelector<HTMLElement>('textarea');
  if (!surface || !field || bubble.offsetHeight > surface.clientHeight * 0.4) return false;
  land();
  const copy = bubble.cloneNode(true) as HTMLElement;
  copy.classList.add('chat-flight');
  copy.setAttribute('aria-hidden', 'true');
  copy.inert = true;
  surface.append(copy);
  const { left, top } = copy.getBoundingClientRect();
  bubble.style.opacity = '0';
  flight = { id, copy, bubble, field, x: left, y: top };
  step(performance.now());
  return true;
}

/** One's own message comes out of the box it was typed in, or rises when it was sent another way. `id` is absent for one that was there before. */
export function useArrival(id: string | undefined): RefObject<HTMLDivElement | null> {
  const mine = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const bubble = mine.current?.querySelector<HTMLElement>('.chat-bubble-mine');
    if (!id || !bubble) return;
    if (id === arrived) {
      if (flight?.id === id) { flight.bubble = bubble; bubble.style.opacity = '0'; }
      return;
    }
    arrived = id;
    const typed = performance.now() - lifted < SOON;
    lifted = -Infinity;
    if (!moves() || (typed && fly(id, bubble))) return;
    mine.current!.animate({ opacity: [0, 1], transform: ['translateY(1.5rem) scale(0.96)', 'none'] }, { duration: RISE, easing: EASE });
  }, [id]);
  return mine;
}

/** Where one's own bubble of a turn stands in the thread, and how far below it the answer begins. */
function placeOf(turn: Element | null | undefined) {
  const mine = turn?.querySelector<HTMLElement>('.chat-bubble-mine');
  const theirs = turn?.querySelector<HTMLElement>('.chat-bubble-theirs');
  if (!mine || !theirs) return undefined;
  // Not by `offsetTop` alone: what came in with an animation is measured from its own box from then on.
  const top = depthOf(mine);
  return { top, gap: depthOf(theirs) - top };
}
const slide = (element: Element | null, by: number) => {
  // Further than this it was not the same place.
  if (by && Math.abs(by) < 240 && moves()) element?.animate({ translate: [`0 ${by}px`, '0 0'] }, { duration: GLIDE, easing: EASE, composite: 'add' });
};

/** The answer that was being written, as it stood when the stored one took its place. */
let written: { place: ReturnType<typeof placeOf>; until: number } | undefined;

/** The typing dots grow into the first words. `above` changes with what stands over the bubble, which then slides instead of jumping. */
export function useGrowing(writing: boolean, above: string): RefObject<HTMLDivElement | null> {
  const bubble = useRef<HTMLDivElement>(null);
  const wrote = useRef(writing);
  const last = useRef<number>(undefined);
  useLayoutEffect(() => {
    const before = last.current;
    last.current = placeOf(bubble.current?.closest('.chat-turn'))?.gap;
    if (before !== undefined && last.current !== undefined) slide(bubble.current?.closest('.chat-parts') ?? bubble.current, before - last.current);
  }, [above]);
  useLayoutEffect(() => {
    const turn = bubble.current?.closest('.chat-turn');
    return () => { written = { place: placeOf(turn), until: performance.now() + SOON }; };
  }, []);
  useLayoutEffect(() => {
    const element = bubble.current;
    const dots = element?.querySelector<HTMLElement>('.chat-typing');
    if (!element || !dots || wrote.current || !writing) return;
    wrote.current = true;
    const words = element.querySelector<HTMLElement>('.lumen-markdown, p');
    if (!words || !moves()) return;
    const style = getComputedStyle(element);
    const edge = { width: element.offsetWidth - element.clientWidth + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight),
      height: element.offsetHeight - element.clientHeight + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) };
    const to = { width: element.offsetWidth, height: element.offsetHeight };
    const from = { width: dots.offsetWidth + edge.width, height: dots.offsetHeight + edge.height };
    // The words keep the lines they will have, so none of them wraps while the bubble is still small.
    element.style.width = '100%';
    words.style.width = `${element.offsetWidth - edge.width}px`;
    element.style.width = '';
    const growing = element.animate({ width: [`${from.width}px`, `${to.width}px`], height: [`${from.height}px`, `${to.height}px`], overflow: ['clip', 'clip'] }, { duration: GLIDE, easing: EASE });
    growing.onfinish = growing.oncancel = () => { words.style.width = ''; };
  }, [writing]);
  return bubble;
}

/** The stored answer stands where the written one stood. What comes in above it, as a time or on a phone the buttons of the question, moves it softly. */
export function useTakingOver(fresh: boolean): RefObject<HTMLElement | null> {
  const turn = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!fresh || !written) return;
    const { place, until } = written;
    written = undefined;
    const now = placeOf(turn.current);
    if (!turn.current || !place || !now || performance.now() > until) return;
    slide(turn.current, place.top - now.top);
    slide(turn.current.querySelector('.chat-theirs'), place.gap - now.gap);
  }, []);
  return turn;
}
