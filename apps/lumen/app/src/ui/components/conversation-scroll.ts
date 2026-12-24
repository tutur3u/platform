import { useLayoutEffect, useRef, useState } from 'react';
import { glide } from './chat-motion';
import { scrollBehavior } from './conversation-preferences';
import { quotedPart } from './conversation-text';

const AT_END = 24;
const AWAY = 160;
/** The button that leads to the end, with the space under it and some room, as the card moves while it goes. */
const BUTTON = 64;
/** Cards that wait for a press: a question for the person, and the one about the web, unless it only says that this model cannot use it. */
const WAITS = '[data-chat-ask="open"], [data-web-offer]:not([data-web-offer="model"])';
/** The stored answer takes the place of the one being written, and its row comes in below it. */
const AFTER = 600;

/**
 * Whether the thread still follows its end after a scroll. Any move up is the reader leaving, however
 * small: a reply that grows many times a second would otherwise pull each small move back.
 * When the box below gets smaller, as after sending a reply, the browser itself moves the thread up: `taller`.
 */
export function followsAfter(following: boolean, { top, before, distance, taller = false }: { top: number; before: number; distance: number; taller?: boolean }) {
  if (distance <= 1) return true;
  if (top < before) return taller && following;
  // Moving down far from the end is the glide to it, or a reader who had already left.
  return distance < AT_END || following;
}

/**
 * The end of a thread is the end of its last message. `below` is the height of what came in under that without moving
 * it, and `left` is all that can still be scrolled. Going there makes it a part of the thread, and so does leaving the end.
 */
export function placeAfter(following: boolean, { top, before, left, below, taller = false }: { top: number; before: number; left: number; below: number; taller?: boolean }) {
  if (below && left - below < -1) return { following: left < AT_END, apart: false };
  const follows = followsAfter(following, { top, before, distance: left - below, taller });
  return { following: follows, apart: follows && below > 0 };
}

/** Whether what came in under the end is out of sight. */
export const isHidden = (left: number, below: number) => below > 0 && left > AT_END;
/** Whether it needs a word when it comes. Somebody who is writing already has a question. */
export const needsWord = ({ left, below, writing }: { left: number; below: number; writing: boolean }) => !writing && isHidden(left, below);

/** Whether a card is where the button to the end would lie, by its place and the lower edge of what can be seen of the thread. */
export const isUnderButton = ({ top, bottom }: Pick<DOMRect, 'top' | 'bottom'>, edge: number) => top < edge && bottom > edge - BUTTON;

/**
 * Keeps the thread at its end while the reader is there, and still while they are not. Replies,
 * Markdown and fonts all change the height after a turn is shown. Without messages it stays at its start.
 * `midway` leaves the first position to whoever opened the thread. While something is `live` the thread glides to
 * what comes in; everything else, as opening a chat, is simply there.
 */
export function useFollowEnd(hasMessages: boolean, midway = false, live = false) {
  const glides = useRef(0);
  if (live) glides.current = Infinity;
  else if (glides.current === Infinity) glides.current = performance.now() + AFTER;
  const follows = useRef(hasMessages);
  follows.current = hasMessages;
  const view = useRef<HTMLDivElement>(null);
  const atEnd = useRef(!midway);
  const followedTop = useRef<number | null>(null);
  const lastTop = useRef(0);
  const lastHeight = useRef(0);
  /** How far the messages stood above the top of the screen. The small window also grows upwards, which moves them without a scroll. */
  const lastPlace = useRef(0);
  /** What came in below the last message. While it stands `apart`, the end of the thread is above it. */
  const late = useRef<HTMLElement>(undefined);
  const apart = useRef(false);
  const [away, setAway] = useState(false);
  /** A card that waits for an answer is where the button would lie. */
  const [covered, setCovered] = useState(false);
  /** Something is there that nobody has seen yet. */
  const [more, setMore] = useState(false);

  const height = () => {
    const last = late.current?.isConnected ? late.current : undefined;
    const before = last?.previousElementSibling as HTMLElement | null | undefined;
    return last && before ? last.offsetTop + last.offsetHeight - before.offsetTop - before.offsetHeight : 0;
  };
  const below = () => apart.current ? height() : 0;
  const left = (viewport: HTMLDivElement) => viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop;
  /** Only messages count: somebody who reads the last one is not away. */
  const isAway = (viewport: HTMLDivElement) => follows.current && !atEnd.current && left(viewport) - height() > AWAY;
  const look = (viewport: HTMLDivElement) => {
    const now = isAway(viewport);
    setAway(now);
    if (!now) return;
    const edge = viewport.getBoundingClientRect().bottom;
    setCovered([...viewport.querySelectorAll(WAITS)].some((card) => isUnderButton(card.getBoundingClientRect(), edge)));
  };
  const place = (viewport: HTMLDivElement) => viewport.scrollTop - viewport.getBoundingClientRect().top;
  const follow = () => {
    const viewport = view.current;
    if (!viewport) return;
    viewport.scrollTop = viewport.scrollHeight - viewport.clientHeight - below();
    followedTop.current = lastTop.current = viewport.scrollTop;
    const before = lastPlace.current;
    lastPlace.current = place(viewport);
    if (lastHeight.current && performance.now() < glides.current) glide(viewport, lastPlace.current - before);
    lastHeight.current = viewport.clientHeight;
  };

  useLayoutEffect(() => {
    const viewport = view.current;
    if (!viewport?.firstElementChild) return;
    const observer = new ResizeObserver(() => {
      if (atEnd.current && follows.current) follow();
      look(viewport);
      setMore((now) => now && isHidden(left(viewport), below()));
    });
    observer.observe(viewport);
    observer.observe(viewport.firstElementChild);
    return () => observer.disconnect();
  }, []);

  return {
    view,
    atEnd,
    away,
    /** Whether a button leads to the end. Never over a card that waits for an answer: it would hide a choice or Send. */
    leads: away && !covered,
    more,
    onScroll: () => {
      const viewport = view.current;
      if (!viewport) return;
      // A reply can grow after a programmatic scroll and before its event arrives.
      const followed = viewport.scrollTop === followedTop.current;
      followedTop.current = null;
      if (!followed) {
        const now = placeAfter(atEnd.current, { top: viewport.scrollTop, before: lastTop.current, left: left(viewport), below: below(), taller: viewport.clientHeight > lastHeight.current });
        atEnd.current = now.following;
        apart.current = now.apart;
        if (viewport.scrollTop !== lastTop.current) setMore(false);
      }
      lastTop.current = viewport.scrollTop;
      lastPlace.current = place(viewport);
      lastHeight.current = viewport.clientHeight;
      look(viewport);
    },
    /** Follows again at once; the sender's own message always comes into view. */
    toEnd: () => {
      atEnd.current = true;
      apart.current = false;
      setAway(false);
      setMore(false);
      follow();
    },
    glideToEnd: () => {
      const viewport = view.current;
      atEnd.current = true;
      apart.current = false;
      setAway(false);
      setMore(false);
      viewport?.scrollTo({ top: viewport.scrollHeight, behavior: scrollBehavior() });
    },
    hold: () => { atEnd.current = false; apart.current = false; },
    /** The person writes, so nothing needs to be pointed out any more. */
    noticed: () => setMore(false),
    /** Something came in after the last message. Whoever is at the end stays exactly where they are. A chat that has only just opened shows it at once. */
    leave: (element: HTMLElement, writing: boolean) => {
      const viewport = view.current;
      late.current = element;
      apart.current = atEnd.current && lastHeight.current > 0;
      if (viewport) setMore(needsWord({ left: left(viewport), below: below(), writing }));
    },
    /** Leads to an answer, there to the bubble the quote is from, or with `mine` to the question above it. */
    jump: (turnId: string, mine = false, quote?: string) => {
      const turn = view.current?.querySelector<HTMLElement>(`[data-chat-turn="${CSS.escape(turnId)}"]`);
      const all = [...turn?.querySelectorAll<HTMLElement>(mine ? '.chat-bubble-mine' : '.chat-bubble-theirs') ?? []];
      const bubble = all[all.length > 1 && quote ? quotedPart(all.map((each) => each.textContent ?? ''), quote) : 0];
      if (!bubble) return;
      atEnd.current = false;
      bubble.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
      bubble.removeAttribute('data-found');
      // Reading the layout restarts the highlight when the same quote is followed twice.
      void bubble.offsetWidth;
      bubble.setAttribute('data-found', '');
      bubble.addEventListener('animationend', () => bubble.removeAttribute('data-found'), { once: true });
    },
  };
}
