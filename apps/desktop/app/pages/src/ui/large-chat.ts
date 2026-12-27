import { getHotkeyManager } from '@tanstack/react-hotkeys';
import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react';
import { useRouterState } from '@tanstack/react-router';
import { flushSync } from 'react-dom';
import { strayLetter, writeHere } from './chat-keyboard';
import { closeBubble, isLarge, type LargeFrom, questionBox, setLarge } from './bubble';
import { scrollBehavior } from './components/conversation-preferences';
import { coverBehind } from './graph-fullscreen';

const OPEN = 320;
const CLOSE = 220;
/** What is in the window shows once there is room for it, and goes before the room does. */
const SHOW = 140;
const HIDE = 70;
const EASE = 'cubic-bezier(0.3, 0, 0, 1)';
type Area = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>;

/** The small window as it stood before it grew. */
let small: Area | undefined;
/** What was pressed to open the large chat. It gets the keyboard back. */
let opener: HTMLElement | undefined;

/** The message at the top of the conversation. Another width gives everything above it another height. */
let reading: { turn: Element; top: number } | undefined;
function markPlace() {
  const view = document.querySelector('[data-chat-window] [data-chat-viewport]');
  const edge = view?.getBoundingClientRect().top ?? 0;
  const turn = [...view?.querySelectorAll('.chat-turn') ?? []].find((item) => item.getBoundingClientRect().bottom > edge);
  reading = turn && { turn, top: turn.getBoundingClientRect().top - edge };
}
export function returnToPlace(view: HTMLElement | null) {
  if (view && reading && view.contains(reading.turn)) view.scrollTop += reading.turn.getBoundingClientRect().top - view.getBoundingClientRect().top - reading.top;
  reading = undefined;
}

/** From the small window, which stays the same chat. */
export function enlarge() {
  markPlace();
  small = document.querySelector('.chat-window')?.getBoundingClientRect();
  setLarge('window');
}

/** Small again at once, for something behind it that was asked for. */
export function makeRoom() {
  if (isLarge()) flushSync(() => { markPlace(); setLarge(undefined); });
}

const within = ({ left, top, width, height }: Area) => width > 0 && height > 0 && top < window.innerHeight && top + height > 0 && left < window.innerWidth;
/** Where the large chat comes from, or goes to. Nothing when that is out of sight. */
function origin(from: LargeFrom): Area | undefined {
  if (from === 'box') {
    const area = questionBox()?.getBoundingClientRect();
    return area && within(area) ? area : undefined;
  }
  if (small) return small;
  const width = Math.min(400, window.innerWidth - 32);
  const height = Math.min(608, window.innerHeight - 64);
  return { left: window.innerWidth - 16 - width, top: window.innerHeight - 16 - height, width, height };
}

/**
 * The window is laid out once, at its full size. Only what is seen of it grows out of the box, with the question field
 * travelling along, so the page is not laid out again for every frame.
 */
function move(section: HTMLElement, from: LargeFrom, back: boolean): Animation[] {
  // The system's reduced motion and the setting for conversations both open it at once.
  if (scrollBehavior() === 'auto' || typeof section.animate !== 'function') return [];
  const options: KeyframeAnimationOptions = { duration: back ? CLOSE : OPEN, delay: back ? HIDE : 0, easing: EASE, fill: 'both', direction: back ? 'reverse' : 'normal' };
  const full = section.getBoundingClientRect();
  const start = origin(from);
  const round = getComputedStyle(section).borderTopLeftRadius || '0px';
  const field = section.querySelector<HTMLElement>('.chat-window-write');
  const list: Animation[] = [];
  if (start) {
    const inset = [start.top - full.top, full.left + full.width - start.left - start.width, full.top + full.height - start.top - start.height, start.left - full.left].map((side) => `${side}px`).join(' ');
    list.push(section.animate({ clipPath: [`inset(${inset} round 0.75rem)`, `inset(0px round ${round})`] }, options));
    if (field) {
      const to = field.getBoundingClientRect();
      const top = from === 'box' ? start.top + (start.height - to.height) / 2 : start.top + start.height - to.height;
      list.push(field.animate({ transform: [`translate(${start.left - to.left}px, ${top - to.top}px)`, 'none'] }, options));
    }
  } else list.push(section.animate({ opacity: [0, 1], transform: ['scale(0.97)', 'none'] }, options));
  for (const part of section.children) if (part !== field) list.push(part.animate({ opacity: back ? [1, 0] : [0, 1] }, { duration: back ? HIDE : SHOW, delay: back ? 0 : OPEN * 0.9, easing: 'linear', fill: 'both' }));
  const behind = section.previousElementSibling;
  if (behind) list.push(behind.animate({ opacity: [0, 1] }, options));
  return list;
}

let escape: (() => void) | undefined;
/** An open record hears Escape before the chat over it does. True when the large chat took it. */
export function escapeLarge() {
  // Without motion it is small already when this returns.
  const act = escape;
  act?.();
  return Boolean(act);
}

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled):not([hidden]), textarea:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])';
/** Tab goes round inside, as in every other dialog. */
export function keepInside(event: { key: string; shiftKey: boolean; target: EventTarget | null; preventDefault(): void }, section: HTMLElement) {
  if (event.key !== 'Tab') return;
  const stops = [...section.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((item) => item.tabIndex >= 0 && !item.closest('[inert]') && item.getClientRects().length > 0);
  const next = event.shiftKey ? stops.at(-1) : stops[0];
  const edge = event.shiftKey ? stops[0] : stops.at(-1);
  if (!next || event.target !== edge && event.target !== section) return;
  if (event.target === section && !event.shiftKey) return;
  event.preventDefault();
  next.focus();
}

/**
 * The window grown to nearly the whole screen: how it opens and leaves, and that nothing behind it can be reached.
 * `inside` closes what is open in it first, and says whether there was something.
 */
export function useLargeChat(section: RefObject<HTMLElement | null>, large: LargeFrom | undefined, inside: () => boolean) {
  const leaving = useRef(false);
  const moving = useRef<Animation[]>([]);

  // Coming back from Chat the window is small again. What it grew from is gone.
  useLayoutEffect(() => { if (large) setLarge(undefined); }, []);

  const go = (to: LargeFrom, then: () => void) => {
    const element = section.current;
    if (!element || leaving.current) return;
    leaving.current = true;
    for (const animation of moving.current) animation.cancel();
    const back = moving.current = move(element, to, true);
    const done = () => {
      flushSync(then);
      for (const animation of back) animation.cancel();
      leaving.current = false;
    };
    if (!back.length) return done();
    // A page that is not drawn finishes no animation.
    void Promise.race([Promise.all(back.map((animation) => animation.finished)).catch(() => undefined), new Promise((resolve) => setTimeout(resolve, HIDE + CLOSE + 200))]).then(done);
  };
  const shrink = () => go('window', () => { markPlace(); setLarge(undefined); });
  const close = () => {
    const back = [opener, questionBox()].find((item) => item?.isConnected);
    // The page behind was never moved, so it must not scroll now either.
    go('box', () => { closeBubble(); requestAnimationFrame(() => (back ?? document.querySelector<HTMLElement>('[data-chat-window] > button'))?.focus({ preventScroll: true })); });
  };
  /** Back to where it came from. */
  const leave = () => large === 'window' ? shrink() : close();
  const latest = useRef({ leave, inside });
  latest.current = { leave, inside };

  useLayoutEffect(() => {
    const element = section.current;
    if (!large || !element) return;
    const before = document.activeElement;
    if (before instanceof HTMLElement && before !== document.body && !element.contains(before)) opener = before;
    else opener = undefined;
    const uncover = coverBehind(element);
    // A record in front of the page stands outside of it.
    const records = [...document.querySelectorAll('[data-record-frame]:not([inert])')];
    for (const record of records) record.setAttribute('inert', '');
    moving.current = move(element, large, false);
    const opened = moving.current;
    void Promise.all(opened.map((animation) => animation.finished)).then(() => { for (const animation of opened) animation.cancel(); }, () => undefined);
    const act = escape = () => { if (!latest.current.inside()) latest.current.leave(); };
    // The keyboard is nowhere after a button that had it is gone.
    const lost = (event: KeyboardEvent) => {
      // The letter itself still arrives, in the box.
      if (strayLetter(event)) return writeHere(element.querySelector('textarea'));
      if (event.target !== document.body || event.defaultPrevented || event.isComposing) return;
      if (event.key === 'Escape') { event.preventDefault(); act(); }
      if (event.key === 'Tab') { event.preventDefault(); element.focus(); }
    };
    // Letters are shortcuts of the page behind, which only `inert` would leave working.
    const resume = getHotkeyManager().suspendCharacterKeys();
    document.addEventListener('keydown', lost);
    return () => {
      document.removeEventListener('keydown', lost);
      resume();
      if (escape === act) escape = undefined;
      uncover();
      for (const record of records) record.removeAttribute('inert');
    };
  }, [large]);

  return { leave, close, shrink, escape: () => { if (!latest.current.inside()) latest.current.leave(); } };
}

/** Which page is shown. Settings open over it. */
export const usePlace = () => useRouterState({ select: ({ location: { pathname, search } }) => JSON.stringify([pathname, { ...search, settingsTab: undefined, settingsPart: undefined }]) });

/** Leads somewhere else, so the page there is not covered. The chat stays open in its corner. */
export function useSmallAfterMove(place: string, large: LargeFrom | undefined) {
  const at = useRef(place);
  useEffect(() => {
    if (at.current === place) return;
    at.current = place;
    if (large) { markPlace(); setLarge(undefined); }
  }, [place, large]);
}
