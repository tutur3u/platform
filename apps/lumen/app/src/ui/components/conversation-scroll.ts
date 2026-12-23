import { useLayoutEffect, useRef, useState } from 'react';
import { glide } from './chat-motion';
import { scrollBehavior } from './conversation-preferences';

const AT_END = 24;
const AWAY = 160;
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
  const [away, setAway] = useState(false);

  const distance = (viewport: HTMLDivElement) => viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop;
  const place = (viewport: HTMLDivElement) => viewport.scrollTop - viewport.getBoundingClientRect().top;
  const follow = () => {
    const viewport = view.current;
    if (!viewport) return;
    viewport.scrollTop = viewport.scrollHeight;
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
      setAway(follows.current && !atEnd.current && distance(viewport) > AWAY);
    });
    observer.observe(viewport);
    observer.observe(viewport.firstElementChild);
    return () => observer.disconnect();
  }, []);

  return {
    view,
    atEnd,
    away,
    onScroll: () => {
      const viewport = view.current;
      if (!viewport) return;
      // A reply can grow after a programmatic scroll and before its event arrives.
      const followed = viewport.scrollTop === followedTop.current;
      followedTop.current = null;
      if (!followed) atEnd.current = followsAfter(atEnd.current, { top: viewport.scrollTop, before: lastTop.current, distance: distance(viewport), taller: viewport.clientHeight > lastHeight.current });
      lastTop.current = viewport.scrollTop;
      lastPlace.current = place(viewport);
      lastHeight.current = viewport.clientHeight;
      setAway(follows.current && !atEnd.current && distance(viewport) > AWAY);
    },
    /** Follows again at once; the sender's own message always comes into view. */
    toEnd: () => {
      atEnd.current = true;
      setAway(false);
      follow();
    },
    glideToEnd: () => {
      const viewport = view.current;
      atEnd.current = true;
      setAway(false);
      viewport?.scrollTo({ top: viewport.scrollHeight, behavior: scrollBehavior() });
    },
    hold: () => { atEnd.current = false; },
    /** Leads to an answer, or with `mine` to the question above it. */
    jump: (turnId: string, mine = false) => {
      const turn = view.current?.querySelector<HTMLElement>(`[data-chat-turn="${CSS.escape(turnId)}"]`);
      const bubble = turn?.querySelector<HTMLElement>(mine ? '.chat-bubble-mine' : '.chat-bubble-theirs');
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
